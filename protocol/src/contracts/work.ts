// Договор «Работы проекта»: то, что читатель спрашивает у проекта, не зная, какая система его ведёт. Словарь документов — виды, места,
// теги и готовые просьбы — живёт в применённом определении ведущей системы: у фабрики — её, у мастерской — её.
import { request, z } from "../define.ts";
import { KindDef, PlaceDef, TagDef } from "./factory.ts";
import { ProjectSystem } from "./fleet.ts";
import { MEMORY_WRITERS } from "./services.ts";

/** Словарь документов проекта. Определение у ведущей системы не применено — словарь пуст. */
export const Dictionary = z.object({ kinds: z.array(KindDef), places: z.array(PlaceDef), tags: z.array(TagDef), asks: z.array(z.string()),
  /** кто пишет память проекта — строки-семейства из определения мастерской; у фабрики и неприменённого определения — список флота */
  writers: z.array(z.string()).default(MEMORY_WRITERS) });
export type Dictionary = z.infer<typeof Dictionary>;

/** Словарь документов проекта для машины и страницы: из применённого определения системы, которая ведёт проект сейчас (system).
 *  project — номер проекта (сессии не нужен). Право — участник проекта, как у чтения его документов. */
export const workDictionary = request("work.dictionary", {
  owner: "work", target: "service", reads: true, uses: ["factory", "workshop", "fleet"],
  input: z.object({ project: z.string().optional() }),
  output: Dictionary.extend({ system: ProjectSystem }),
});
