// Настройки человека (prefs).
import { Done, request, z } from "../define.ts";

/** Свои настройки человека: закреплённые сессии, порядок, вид. Только с его устройства: сессия идёт с пропуском машины и личного не читает и не пишет.
 *  Ввод строгий: лишнее поле — отказ формы, а не молчаливая запись. prefix — только ключи с этим началом. */
export const prefsGet = request("prefs.get", {
  owner: "prefs", target: "service", deviceOnly: true, reads: true,
  input: z.strictObject({ prefix: z.string().optional() }), output: z.object({ values: z.record(z.string(), z.unknown()) }),
});
/** Запись одной своей настройки: value — значение целиком, null — снять. */
export const prefsSet = request("prefs.set", {
  owner: "prefs", target: "service", deviceOnly: true,
  input: z.strictObject({ name: z.string(), value: z.unknown() }).refine((i) => i.value !== undefined, "нужно value: значение или null"), output: Done,
});
