// Форма от сервера инструментов (вопрос вида form): поля по её схеме, готовность и ответ — одним правилом у всех страниц.

export type FormField = { key: string; title: string; type: "string" | "number" | "boolean" | "enum"; required: boolean; options?: Array<{ value: string; label: string }>; about?: string; initial: unknown };
type Values = Record<string, unknown>;
const filled = (f: FormField, values: Values): boolean => f.type === "boolean" || (values[f.key] !== "" && values[f.key] != null);

/** Поля формы: строка, число, флажок, выбор. */
export function formFields(schema: unknown): FormField[] {
  const s = (schema ?? {}) as { properties?: Record<string, Record<string, any>>; required?: string[] };
  return Object.entries(s.properties ?? {}).map(([key, p]) => {
    const choices: string[] | undefined = p.enum ?? p.oneOf?.map((o: { const: string }) => o.const);
    const names: string[] | undefined = p.enumNames ?? p.oneOf?.map((o: { title?: string; const: string }) => o.title ?? o.const);
    const type = choices ? "enum" : p.type === "boolean" ? "boolean" : p.type === "number" || p.type === "integer" ? "number" : "string";
    return {
      key, title: p.title ?? key, type, required: (s.required ?? []).includes(key), ...(p.description ? { about: p.description } : {}),
      ...(choices ? { options: choices.map((value, i) => ({ value, label: names?.[i] ?? value })) } : {}),
      initial: p.default ?? (type === "boolean" ? false : ""),
    };
  });
}
/** Заполнена ли форма: обязательные поля не пусты. */
export const formReady = (fields: FormField[], values: Values): boolean => fields.every((f) => !f.required || filled(f, values));
/** Ответ формы: пустые необязательные поля не уходят. */
export const formAnswer = (fields: FormField[], values: Values): { action: "accept"; content: Values } => ({ action: "accept", content: Object.fromEntries(fields.filter((f) => filled(f, values)).map((f) => [f.key, values[f.key]])) });
