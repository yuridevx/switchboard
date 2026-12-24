// Договор словаря документов проекта: виды, места, теги и готовые просьбы. Живёт словарь в применённом определении мастерской;
// его читают память и страница.
import { Name, request, z } from "../define.ts";
import { MEMORY_WRITERS } from "./models.ts";

/** Состояние документа: слова состояний у каждого вида свои. */
export const EntityState = z.enum(["ok", "bad", "ask", "work", "none"]);
export type EntityState = z.infer<typeof EntityState>;
/** Вид документа — слово устава проекта: имя, слово для людей (title — много, one — один), что это за вид (about) и слова
 *  состояний — свои у каждого проекта. Срезы и правила мест — такие же виды: платформа не знает ни одного вида по имени.
 *  many — документов этого вида сотни (эталоны, случаи): в структуре они не стоят по одному, место показывает их плиткой
 *  и списком, а в оглавление для агента идут числом. once — вид одноразовых документов (срез, разбор): такой документ стоит
 *  в оглавлении для агента, только пока в нём есть закреплённое или предложение. must — схема вида: блоки, которые обязаны
 *  быть на странице документа (name — id блока на странице). skill — документы этого вида — скилы сессий проекта: имя документа —
 *  имя скила, описание документа — описание скила, текст для агента — текст скила; сессии получают их штатным путём Claude Code. */
export const KindDef = z.strictObject({
  name: Name, title: z.string().min(1), one: z.string().optional(), about: z.string().optional(),
  states: z.partialRecord(EntityState, z.string()).optional(), many: z.boolean().optional(), once: z.boolean().optional(), skill: z.boolean().optional(),
  must: z.array(z.strictObject({ name: z.string(), title: z.string() })).optional(),
});
export type KindDef = z.infer<typeof KindDef>;
/** Место в дереве проекта: путь (fight/dodge), имя и одна строка, что это. На места ссылаются документы. */
export const PlaceDef = z.strictObject({ path: z.string().min(1), title: z.string().min(1), about: z.string().optional() });
export type PlaceDef = z.infer<typeof PlaceDef>;
/** Тег проекта — словарь устава: имя (им помечают документы и его выбирает сессия), слово для людей и одна строка, что он значит.
 *  Сессия с тегом получает закреплённое его документов в системный промпт и заметки об их изменениях; документы тега стоят в её
 *  индексе. index — документы тега стоят в индексе каждой сессии проекта, и той, что тег не выбирала. */
export const TagDef = z.strictObject({ name: z.string().min(1), title: z.string().optional(), about: z.string().optional(), index: z.boolean().optional() });
export type TagDef = z.infer<typeof TagDef>;

/** Словарь документов проекта — из определения мастерской; у встроенного он пуст. */
export const Dictionary = z.object({ kinds: z.array(KindDef), places: z.array(PlaceDef), tags: z.array(TagDef), asks: z.array(z.string()),
  /** кто пишет память проекта — строки-семейства из определения мастерской; не названы — список флота */
  writers: z.array(z.string()).default(MEMORY_WRITERS),
  /** текст непрерывного режима проекта; своего нет — поля нет: действует текст флота */
  persist: z.string().optional(),
  /** окно, по которому сжимаются разговоры сессий Claude Code проекта, токены; не названо — окно модели */
  compact: z.number().optional() });
export type Dictionary = z.infer<typeof Dictionary>;

/** Словарь документов проекта для машины и страницы — из применённого определения мастерской.
 *  project — номер проекта (сессии не нужен). Право — участник проекта, как у чтения его документов. */
export const workDictionary = request("work.dictionary", {
  owner: "workshop", target: "service", reads: true, uses: ["fleet"],
  input: z.object({ project: z.string().optional() }),
  output: Dictionary,
});
