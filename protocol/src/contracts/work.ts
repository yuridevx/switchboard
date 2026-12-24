// Договор словаря документов проекта: виды, места, теги и готовые просьбы. Живёт словарь в применённом определении мастерской;
// его читают память и страница.
import { Name, request, z } from "../define.ts";
import { MEMORY_WRITERS } from "./models.ts";

/** Вид документа — слово устава проекта: имя, слово для людей (title — много, one — один), что это за вид (about) .
 *  Срезы и правила мест — такие же виды: платформа не знает ни одного вида по имени.
 *  states и many никто не читает: стоят в схеме, пока их несут определения проектов. */
export const KindDef = z.strictObject({
  name: Name, title: z.string().min(1), one: z.string().optional(), about: z.string().optional(),
  states: z.record(z.string(), z.string()).optional(), many: z.boolean().optional(),
});
export type KindDef = z.infer<typeof KindDef>;
/** Место в дереве проекта: путь (fight/dodge), имя и одна строка, что это. На места ссылаются документы. owner — роль, которая за место отвечает:
 *  ей человек пишет о нём с карты; у места карты (map) это хозяин самой карты. Не назван — «никто не отвечает»: у места выше его не берут. */
export const PlaceDef = z.strictObject({ path: z.string().min(1), title: z.string().min(1), about: z.string().optional(), owner: Name.optional() });
export type PlaceDef = z.infer<typeof PlaceDef>;
/** Тег проекта — словарь устава: имя (им помечают документы и его выбирает сессия), слово для людей и одна строка, что он значит.
 *  Записи тега стоят в индексе сессии с этим тегом; запись, нужная каждой
 *  сессии, тегов не несёт. */
export const TagDef = z.strictObject({ name: z.string().min(1), title: z.string().optional(), about: z.string().optional() });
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
