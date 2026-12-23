// Мок: два разных проекта в настоящем размере — чтобы документы и закреплённое проверялись не на игрушке и не на одном проекте.
// «Бот»: 13 систем, под ними группы до третьего уровня, устав, правила, 26 дизайнов, срезы, 144 эталона, 189 случаев, 12 отрезков пути
// (размеры — как у живого проекта-бота). Switchboard: 7 частей и их модули, устав, правила частей, 27 дизайнов, 1081 эталон-тест;
// закреплённое в нём — строки устава этого репозитория. Виды документов и слова их состояний у проектов разные: их называет устав
// каждого проекта, страница о них заранее ничего не знает. У каждого документа — визуальная страница (web/public/mock-site).
// Части документа — закреплённые и предложенные — лежат здесь (Seed); свободная часть его версии для агента — текст:
// у главных документов он написан (botFree, SB_FREE), у сотен — складывается по виду (freeOf).
import { under, type EntityState, type Held, type KindDef, type MemoryDoc, type MemoryPart, type PlaceDef, type Ref, type TagDef, type UseRow } from "@sb/protocol";

/** Виды устава обоих проектов, которыми пользуется рабочая сессия мока: срез она рисует по просьбе человека, правила места —
 *  когда закрепляемое не ложится ни в один документ. Платформа этих имён не знает: это слова устава. */
export const VIEW = "view";
export const RULES = "rules";

/** Запись в моке: строка реестра памяти; made — откуда она взялась и кем положена: из этого складывается первая строка журнала. */
export type Entity = Omit<MemoryDoc, "rev" | "hash"> & { rev?: number; made?: { from: string; by: string; commit?: string }; note?: string | null };
/** Часть документа в моке. by и at — кто и когда предложил или когда закреплено: из них складывается «откуда» (src).
 *  then — что будет после «да»: state — исход проверки, если она уже есть (мок играет и за неё), note — чего части ещё
 *  не хватает, row — что станет с документом;
 *  no — что станет с документом, когда человек отклонит последнее предложение в нём. */
/** Часть документа в моке: заголовок секции — её слова (в моке секция — одна строка), пока его не назвали отдельно. */
export type Seed = Omit<MemoryPart, "title" | "name"> & { title?: string; by?: string; at?: number; then?: { state?: "ok" | "bad"; note?: string; row?: Partial<Entity> } };
/** Правила места — документ, куда встаёт закреплённое о месте, у которого нет другого документа; pic — картинка его страницы. */
export const rulesId = (place: string) => (place ? `rules-${place.replaceAll("/", "-")}` : "rules");
export const rulesRow = (site: string, place: string, title: string, at: number, pic?: string): Entity => {
  const id = rulesId(place), name = place ? `Правила: ${title}` : "Правила проекта";
  return { id, place, kind: RULES, title: name, about: "Закреплённое об этом месте", rev: 1, state: "ok", at, page: `../doc.html?${new URLSearchParams({ site, page: id, title: name, ...(pic ? { pic } : {}) })}` };
};
/** Что есть в «Арене»: записи под областями карты — с кодом, который держат, нарисованной страницей и новым за неделю. Слова придуманы. */
export const arenaFeats = (T: number): Entity[] => ([
  ["doors", "move/doors", "Проход через двери", "Дверь арены входит в путь, когда она открыта", ["bot/Falcon.Move/Doors.cs"], "дверь на Валах поместья бот больше не ждёт"],
  ["chest", "move", "Сундуки по дороге", "Открывает сундук и дожидается добычи", ["bot/Falcon.Move/Chest.cs"]],
  ["aim", "fight", "Выбор цели", "Кого бить первым и куда стрелять", ["bot/Falcon.Fight/Target.cs", "fight/*.sql"]],
  ["bosses", "fight", "Карточки боссов", "Что умеет босс и как от этого уйти", ["bot/Falcon.Fight/Hazards.cs"], "у Лахланна кувырок больше не ведёт в стену"],
  ["windows", "farm", "Окна фермы", "Сколько окон играет и почему остальные стоят", ["tools/windows.mjs"]],
  ["frames", "farm", "Кадры боя", "Запись боя для разбора", ["bot/Falcon.Record/"]],
] as Array<[id: string, place: string, title: string, about: string, code: string[], news?: string]>).map(([id, place, title, about, code, news], i) => ({
  id, place, kind: "feature", title, about, rev: 1, state: "ok", at: T - (i + 2) * DAY, code, ...(i < 4 ? { drawn: T - DAY, page: `../doc.html?${new URLSearchParams({ site: "arena", page: id, title, pic: "layers" })}` } : {}), ...(news ? { news: { at: T - 2 * DAY, text: news } } : {}),
}));
/** Человек в моке: его словом закреплено. */
export const YOU = "вы";
/** Закреплённое и есть источник: у части записано, чьим словом, когда и в каком разговоре она закреплена; у предложенной — кто
 *  и когда её предложил. words — слова человека и его разговор, по имени части. */
const sourced = (list: Seed[], words: Record<string, [said: string, session: string]>): Seed[] => list.map((p) => {
  const [said, session] = words[p.id] ?? [];
  return { ...p, src: p.state === "ask" ? { who: p.by ?? "агент", at: p.at ?? 0, ...(p.by ? { session: p.by } : {}) } : { who: YOU, at: p.at ?? 0, ...(said ? { words: said } : {}), ...(session ? { session } : {}) } };
});
/** Что это за документ — одной строкой: из имён и описаний складывается оглавление для агента. У сотен документов строка складывается по виду. */
const aboutOf = (e: Entity): string =>
  e.kind === "etalon" ? `Запись игры и «должно» знатока: ${shouldOf(e.place)}`
  : e.kind === "case" ? "Случай из захода: что бот сделал не так"
  : e.kind === "leg" ? "Время бота на отрезке к времени сильного игрока"
  : e.kind === "test" ? "Свойство части на её зафиксированном входе"
  : e.kind === "design" ? `Решение по «${e.title}»: как надо и из каких срезов состоит`
  : e.kind === RULES ? "Закреплённое об этом месте"
  : `Показывает: ${e.title.charAt(0).toLowerCase()}${e.title.slice(1)}`;
/** Каждому документу — описание, версия и теги через весь проект; lacks — каких блоков, обязательных для вида, на странице нет. */
const dress = (rows: Entity[], about: Record<string, string>, tags: Record<string, string[]>, lacks: Record<string, string[]> = {}): Entity[] => rows.map((e) => ({
  ...e, about: about[e.id] ?? e.about ?? aboutOf(e), rev: e.rev ?? 1,
  ...(tags[e.id] ? { tags: [...(e.tags ?? []), ...tags[e.id]!] } : {}), ...(lacks[e.id] ? { notes: lacks[e.id]!.map((block) => ({ sign: "блок", text: `нет блока ${block}`, block })) } : {}),
}));
/** Места проекта — список устава: путь, имя и одна строка, что это. */
const places = (tree: Array<[place: string, id: string, title: string, note?: string]>): PlaceDef[] => tree.map(([place, id, title, note]) => ({ path: place ? `${place}/${id}` : id, title, ...(note ? { about: note } : {}) }));
/** Новая запись ждёт слова человека — в её документе предложение закрепить её целиком: «эта запись — образец». */
const etalonAsks = (rows: Entity[], T: number, by: string): Seed[] => rows.filter((e) => e.kind === "etalon" && e.note === "новая запись").map((e) => ({
  id: `et-${e.id}`, doc: e.id, place: e.place, held: "etalon", state: "ask", text: "Эта запись — образец: так и должно быть", by, at: e.at ?? T,
  then: { state: "ok", note: "образец по вашему слову", row: { state: "ok", note: "ваше слово" } },
}));
/** Слова «должно» у эталона — по месту: те же, что рисует его страница. */
const shouldOf = (place: string) => (place.endsWith("/pool") ? "бот не стоит в луже дольше секунды" : place.includes("dodge") ? "из зоны удара бот выходит до его конца" : place.startsWith("fight") ? "цель — ближайший враг, который бьёт по боту" : "бот доходит до цели по прямому пути и не возвращается по пройденному");
/** Свободная часть версии для агента по виду документа — у сотен документов её никто не писал руками. */
export function freeOf(e: Entity): string[] {
  const src = e.made ? [`Запись — \`${e.made.from}\`, картинку из неё строит \`${e.made.by}\`.`] : [];
  if (e.kind === "etalon") return [`**Должно:** ${shouldOf(e.place)}. ${e.state === "none" ? "Подписи знатока ещё нет." : "Подписал знаток."}`, ...src];
  if (e.kind === "case") return ["Случай из захода: что бот сделал не так и к какому классу это относится, решает разборщик.", ...src];
  if (e.kind === "leg") return [`Время бота на отрезке к времени сильного игрока${e.note ? `: ${e.note}` : ""}.`];
  if (e.kind === "test") return [`Свойство проверяет \`${e.made?.by ?? "тест"}\` на своём зафиксированном входе. Источник свойства — ${e.tags?.[0] ?? "код"}.`];
  if (e.kind === "design") return [`Как сделать, решают кодеры: решение разбито на срезы${e.note ? ` — ${e.note}` : ""}.`];
  if (e.kind === VIEW) return [`Показывает: ${e.title.charAt(0).toLowerCase()}${e.title.slice(1)}.`, ...(e.made ? [`Собрано: ${e.made.from}${e.made.commit ? `, ревизия ${e.made.commit}` : ""}.`] : [])];
  return [];
}

/** Случайность с зерном: одни и те же данные при каждом запуске. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const pickState = (r: () => number, share: Array<[EntityState, number]>): EntityState => {
  let x = r();
  for (const [s, w] of share) if ((x -= w) < 0) return s;
  return share[0]![0];
};
const DAY = 86_400_000;
/** Страница на сайте документов: в моке несколько страниц-образцов, что показать — в адресе. */
const page = (file: string, o: Record<string, string>) => `../${file}?${new URLSearchParams(o)}`;
const tagsOf = (r: () => number, tags: Array<[string, number]>) => tags.filter(([, p]) => r() < p).map(([t]) => t);

/** Вид «Скилы» обоих проектов: документы этого вида сессии проекта получают скилами. Имя вида — слово устава. */
export const SKILL = "skill";
/** Скилы «Бота»: имя документа — имя скила; описание — строка, по которой модель решает, брать ли скил; рабочий текст — шаги. */
const BOT_SKILLS: Array<[id: string, place: string, title: string, about: string, work: string[], rev: number]> = [
  ["triage", "", "Разбор случая", "Разбор случая, в котором бот сделал не так: бери, когда пришёл тикет со случаем или эталон стал красным. Итог — класс, причина с кадром записи и место в коде.",
    ["## Шаги\n1. Открой запись случая: `node tools/render.mjs <случай>` — картинка по кадрам.\n2. Найди первый кадр, где бот ушёл от «должно», и назови его номером.\n3. Выбери класс из словаря разбора (`verify/classes.md`).\n4. Найди место в коде по журналу решений этого кадра.\n5. Сдай тикет знатоку: класс, кадр, место.", "Если запись не открывается — тикет встаёт с причиной; чинить рендер этим скилом не надо."], 4],
  ["sign-etalon", "", "Подпись эталона", "Подпись новой записи образцом: бери, когда запись ждёт подписи знатока. Итог — слова «должно» у записи и предложение закрепить её целиком.",
    ["## Шаги\n1. Посмотри запись целиком, не по кадрам.\n2. Напиши «должно» одной строкой — что бот обязан сделать в этой сцене.\n3. Положи документ записи с предложением «эта запись — образец».\n4. Жди слова человека: до него запись в приёмку не идёт."], 2],
  ["dodge-check", "fight/dodge", "Проверка уклонения", "Прогон эталонов уклонения перед сдачей среза боя: бери, когда срез трогает уклонение, лужи, лучи или зоны удара. Итог — число красных и их записи.",
    ["## Шаги\n1. `node tools/etalons.mjs fight/dodge` — прогон всех эталонов места.\n2. Красный эталон — открой запись и сравни с «должно».\n3. Число красных и их имена — в сдачу среза."], 1],
];

/** Словарь тегов «Бота» из его устава. */
export const BOT_TAG_DEFS: TagDef[] = [
  { name: "процесс", title: "Процесс", about: "Как идёт работа: роли, передачи, сроки" },
  { name: "зависимости", title: "Зависимости", about: "Кто на кого может опираться" },
  { name: "бой", title: "Бой", about: "Цель, умения, уклонение, фляги" },
  { name: "боссы", title: "Боссы", about: "Карточки боссов и ударов, арены" },
  { name: "движение", title: "Движение", about: "Путь, местность, застревание" },
  { name: "кампания", title: "Кампания", about: "Маршрут актов, квесты, переходы" },
  { name: "платформа", title: "Платформа", about: "Основа, сессия, вещи, сила персонажа, проверка" },
];
const BOT_PLACE_TAG: Record<string, string> = { fight: "бой", bosses: "боссы", move: "движение", campaign: "кампания" };
/** Словарь тегов Switchboard: один общий. */
export const SB_TAG_DEFS: TagDef[] = [{ name: "проект", title: "Проект", about: "Устав, дизайны и срезы Switchboard" }];

/* ===== Бот ===== */
const BOT_TREE: Array<[place: string, id: string, title: string, note?: string]> = [
  ["", "campaign", "Кампания", "Маршрут актов, квесты, переходы, возвраты в город"], ["", "bosses", "Боссы", "Карточки боссов и ударов, решатель ударов, арены"],
  ["", "fight", "Бой", "Выбор цели, умения, уклонение, фляги, смерть и возврат"], ["", "move", "Движение", "Путь, местность, разведка зоны, двери, застревание"],
  ["", "loot", "Вещи", "Подбор, фильтр, инвентарь, тайник, продавец"], ["", "power", "Сила персонажа", "Уровни, дерево, камни и умения, экипировка"],
  ["", "endgame", "Эндгейм", "Карты, торговля, ферма"], ["", "session", "Сессия", "Запуск клиента, вход, персонаж, обрывы"],
  ["", "base", "Основа", "Чтение игры в снимок, команды, такт и уровни решений"], ["", "offsets", "Смещения", "Адреса игры после патча: поиск, проверка, доставка"],
  ["", "watch", "Наблюдаемость", "Журнал решений, пульт, оверлей, сводки потерь"], ["", "verify", "Проверка", "Эталоны, перегон записи, стенд, приёмка"],
  ["", "headless", "Безголовый клиент", "Клиент без видеокарты для объёма прогонов"],
  ["fight", "target", "Выбор цели"], ["fight", "skills", "Умения"], ["fight", "dodge", "Уклонение"], ["fight", "flasks", "Фляги"], ["fight", "death", "Смерть и возврат"], ["fight", "threat", "Удары врагов"],
  ["fight/dodge", "area", "Удары по площади"], ["fight/dodge", "beam", "Лучи и снаряды"], ["fight/dodge", "pool", "Лужи и огонь"],
  ["move", "path", "Путь"], ["move", "stuck", "Застревание"], ["move", "scout", "Разведка зоны"], ["move", "doors", "Двери"],
  ["campaign", "act1", "Акт 1"], ["campaign", "act2", "Акт 2"], ["campaign", "act3", "Акт 3"], ["campaign", "town", "Возвраты в город"], ["campaign", "portals", "Порталы"],
  ["base", "tick", "Такт"], ["base", "commands", "Канал команд"], ["base", "snapshot", "Снимок игры"],
  ["loot", "pickup", "Подбор"], ["loot", "filter", "Фильтр"], ["loot", "stash", "Тайник"],
];
export const BOT_KINDS: KindDef[] = [
  { name: "charter", title: "Устав", one: "устав", about: "Роли проекта и передачи между ними" },
  { name: "rules", title: "Правила", one: "правила", about: "Закреплённое о месте, которое не легло в другой документ" },
  { name: "source", title: "Источники", one: "источник", about: "Слова человека как сказаны: закреплены целиком" },
  { name: "design", title: "Дизайны", one: "дизайн", about: "Решение, принятое до кода", states: { ok: "принят", ask: "ждёт слова", work: "в срезах", none: "черновик" } },
  { name: "etalon", title: "Эталоны", one: "эталон", about: "Запись игры и то, как в ней должно быть", many: true, states: { ok: "держит", bad: "не держит", ask: "ждёт слова", none: "без подписи" } },
  { name: "view", title: "Срезы", one: "срез", about: "Взгляд на проект, нарисованный по просьбе человека" },
  { name: "skill", title: "Скилы", one: "скил", about: "Как сессии проекта делают повторяющуюся работу" },
  { name: "case", title: "Случаи", one: "случай", about: "Что бот сделал не так в заходе", many: true, states: { ok: "закрыт", bad: "повторился", work: "в разборе", none: "без класса" } },
  { name: "leg", title: "Отрезки", one: "отрезок", about: "Время бота на отрезке пути", many: true, states: { ok: "в эталоне", bad: "вдвое медленнее", none: "без эталона" } },
];
const WORDS = ["стена", "мост", "дверь", "угол", "стая", "удар", "сундук", "портал", "лестница", "ловушка", "огонь", "лёд", "рычаг", "берег", "склеп", "башня"];
const DOES = ["цель за", "упор в", "обход через", "стоянка у", "повтор у", "вход в", "выход из", "уход от"];
const BOT_TAGS: Array<[string, number]> = [["босс", 0.22], ["стая", 0.3], ["мили", 0.25], ["дальний бой", 0.2], ["регрессия", 0.08]];

export const BOT_PLACES = places(BOT_TREE);
export function botRows(T: number): Entity[] {
  const r = rng(11), out: Entity[] = [];
  const title = () => `${DOES[Math.floor(r() * DOES.length)]} ${WORDS[Math.floor(r() * WORDS.length)]}`;
  // дизайны: у системы и у её больших групп
  const designs: Array<[place: string, title: string]> = [
    ...BOT_TREE.filter(([place]) => !place).map(([, id, t]) => [id, t] as [string, string]),
    ["fight/dodge", "Бой: уклонение"], ["fight/flasks", "Бой: фляги"], ["fight/death", "Бой: смерть и возврат"], ["fight/target", "Бой: выбор цели"], ["fight/threat", "Бой: удары врагов"],
    ["move/stuck", "Движение: застревание"], ["move/scout", "Движение: разведка зоны"], ["move/path", "Движение: вход в зону"],
    ["campaign/town", "Кампания: возвраты в город"], ["campaign", "Кампания: порядок шагов"], ["campaign/portals", "Кампания: порталы"],
    ["base/tick", "Основа: уровни решений"], ["base/commands", "Основа: канал команд"],
  ];
  const ASK = new Set(["Бой: фляги", "Движение: застревание"]);
  designs.forEach(([place, t], i) => {
    const state: EntityState = ASK.has(t) || t === "Эндгейм" ? "none" : pickState(r, [["ok", 0.78], ["work", 0.22]]);
    out.push({
      id: `design-${i + 1}`, place, kind: "design", title: t, state, at: T - Math.floor(r() * 20) * DAY, page: page("page.html", { site: "bot", page: `design-${i + 1}`, kind: "Дизайн", title: t, state, place }),
      note: state === "work" ? `срезов ${1 + Math.floor(r() * 4)} из ${5 + Math.floor(r() * 4)}` : null, made: { from: `design/${place.split("/")[0]}.md`, by: "design@server", commit: "083fb20" },
    });
  });
  // эталоны и случаи: размер по местам — как у живого проекта; картинку эталона строит код проекта из записи игры
  const fill = (kind: string, word: string, per: Record<string, number>, share: Array<[EntityState, number]>, notes: Partial<Record<EntityState, string[]>>) => {
    let n = 0;
    for (const [place, count] of Object.entries(per))
      for (let i = 1; i <= count; i++) {
        const state = pickState(r, share), t = title(), fight = place.startsWith("fight");
        const note = notes[state]?.[Math.floor(r() * notes[state]!.length)] ?? null;
        const id = `${kind}-${++n}`, o = { site: "bot", page: id, kind: word, title: t, state, place, ...(note ? { note } : {}) };
        out.push({
          id, place, kind, title: t, tags: tagsOf(r, BOT_TAGS), state, at: T - Math.floor(r() * 30) * DAY, note,
          page: page(fight && kind === "etalon" ? "etalon.html" : "page.html", o),
          made: { from: `${kind === "etalon" ? "etalons" : "cases"}/${place}/${String(i).padStart(3, "0")}/record.jsonl`, by: fight ? "tools/draw-fight.mjs" : "tools/draw.mjs", commit: "083fb20" },
        });
      }
  };
  fill("etalon", "Эталон", {
    "fight/target": 10, "fight/skills": 12, "fight/dodge/area": 9, "fight/dodge/beam": 7, "fight/dodge/pool": 6, "fight/flasks": 8, "fight/death": 9, "fight/threat": 16,
    "campaign/act1": 10, "campaign/act2": 8, "campaign/act3": 4, "campaign/town": 3, "campaign/portals": 3, "base/tick": 8, "base/commands": 8, "base/snapshot": 6,
    "move/path": 5, "move/stuck": 4, "move/scout": 3, "move/doors": 3, headless: 1, verify: 1,
  }, [["ok", 0.9], ["bad", 0.04], ["none", 0.06]], { ok: ["знаток, 21 ноя.", "знаток, 24 ноя.", "знаток, 26 ноя."], bad: ["красный на голове ствола", "красный после среза 4а"], none: ["ждёт подписи знатока"] });
  // лужи и огонь — больное место: срез «обход огня» ещё в работе
  for (const e of out.filter((x) => x.kind === "etalon" && x.place === "fight/dodge/pool").slice(0, 4)) Object.assign(e, { state: "bad", note: "красный после среза 4а", page: e.page!.replace(/state=[a-z]+/, "state=bad") });
  fill("case", "Случай", {
    "fight/target": 24, "fight/skills": 30, "fight/dodge/area": 22, "fight/dodge/beam": 14, "fight/dodge/pool": 12, "fight/flasks": 14, "fight/death": 18, "fight/threat": 24,
    "campaign/act1": 8, "campaign/act2": 6, "campaign/act3": 3, "campaign/town": 2, "campaign/portals": 2, "loot/pickup": 4, "loot/filter": 2, "loot/stash": 2, watch: 1, "base/tick": 1,
  }, [["ok", 0.8], ["bad", 0.04], ["work", 0.08], ["none", 0.08]], { bad: ["повторился на сборке 083fb20"], work: ["у разборщика"], none: ["класс не назван"] });
  // отрезки пути: время бота к эталону сильного игрока — число качества
  const LEGS = ["Берег → город", "Город → Глинистая нора", "Нора → Грязевая яма", "Яма → город", "Город → Гревуд", "Гревуд → Красная долина", "Долина → Мрачная чаща", "Чаща → город", "Город → Кладбище", "Кладбище → Склеп", "Склеп → Особняк", "Особняк → город"];
  LEGS.forEach((t, i) => {
    const q = Math.round((0.35 + r() * 0.65) * 100) / 100;
    const state: EntityState = i === 9 ? "none" : q < 0.5 ? "bad" : "ok";
    out.push({ id: `leg-${i + 1}`, place: i % 3 === 2 ? "campaign/act1" : "move/path", kind: "leg", title: t, state, at: T - Math.floor(r() * 3) * DAY, page: "../bot-move/index.html", note: state === "none" ? "эталон не записан" : `бот ${Math.round(71 / q)} с · эталон 71 с`, made: { from: "журнал заходов · запись сильного игрока", by: "tools/legs.mjs", commit: "083fb20" } });
  });
  // новые записи боя: ждут слова человека — образец это или нет
  for (const e of [...out.filter((x) => x.kind === "etalon" && x.place === "fight/threat").slice(0, 3), ...out.filter((x) => x.kind === "etalon" && x.place === "fight/dodge/beam").slice(0, 2)]) Object.assign(e, { state: "none", note: "новая запись", at: T - 5 * 3_600_000, page: e.page!.replace(/state=[a-z]+/, "state=ok").replace(/&note=[^&]*/, "") });
  // документы, которых мало: устав, правила, срезы. Страницу рисует агент (.html) или пульт по данным (.json)
  out.push(
    { id: "charter", place: "", kind: "charter", title: "Устав проекта", state: "ok", at: T - 4 * DAY, page: page("flow.html", { site: "bot", page: "charter", flow: "charter" }), made: { from: "workshop.json · карточки ролей", by: "cto@server", commit: "5b1e0c7" } },
    rulesRow("bot", "", "", T - 9 * DAY, "layers"),
    { id: "words-bug", place: "", kind: "source", title: "Как должен идти баг: слова 26 ноя.", state: "ok", at: T - 4 * DAY, page: page("words.html", { site: "bot", page: "words-bug" }), made: { from: "голосовая заметка 26 ноя.", by: "show@server" } },
    { id: "note-pool", place: "fight/dodge/pool", kind: VIEW, title: "Почему лужи красные", state: "ok", at: T - 20 * 3_600_000, page: page("note.html", { site: "bot", page: "note-pool" }), made: { from: "эталоны луж · журнал заходов", by: "cto@server", commit: "083fb20" } },
    { id: "flow-bug", place: "", kind: VIEW, title: "Как баг идёт от входа до ревью", state: "ok", at: T - 3 * 3_600_000, page: page("flow.html", { site: "bot", page: "flow-bug", flow: "bug" }), made: { from: "устав проекта · тикеты за 7 дней", by: "show@server", commit: "5b1e0c7" } },
    { id: "deps-fight", place: "fight", kind: VIEW, title: "Кто зависит от боя", state: "ok", at: T - 26 * 3_600_000, page: page("deps.html", { site: "bot", page: "deps-fight", place: "fight" }), made: { from: "код", by: "show@server", commit: "083fb20" } },
    // «О проекте» — обычный документ корня: закреплённое в документах корня получает каждая сессия проекта в системном промпте
    { id: "about", place: "", kind: RULES, title: "О проекте", state: "ok", rev: 3, at: T - 6 * DAY, page: `../doc.html?${new URLSearchParams({ site: "bot", page: "about", title: "О проекте" })}`, made: { from: "слова человека", by: "cto@server" } },
    // скилы — документы вида с пометкой skill: сессии проекта получают их как «docs:имя»
    ...BOT_SKILLS.map(([id, place, title, , , rev], i): Entity => ({ id, place, kind: SKILL, title, state: "ok", rev, at: T - (2 + i * 3) * DAY, page: page("skill.html", { site: "bot", page: id }), made: { from: "слова человека · разборы за ноябрь", by: "cto@server" } })),
  );
  // дизайны несут тег своей системы: по нему сессия получает их закреплённое и строки индекса
  for (const e of out) if (e.kind === "design" || e.kind === VIEW) e.tags = [...(e.tags ?? []), BOT_PLACE_TAG[e.place.split("/")[0]!] ?? "платформа"].filter((t, i, a) => a.indexOf(t) === i);
  return dress(out, BOT_ABOUT, BOT_DOC_TAGS, { [out.find((e) => e.kind === "design" && e.title === "Эндгейм")!.id]: ["words"] });
}
const BOT_ABOUT: Record<string, string> = {
  about: "Кто мы, что строим и как здесь принято работать",
  ...Object.fromEntries(BOT_SKILLS.map(([id, , , about]) => [id, about])),
  charter: "Роли проекта и передачи между ними: кто что кому отдаёт и при каком условии",
  rules: "Слои проекта и кто на кого может опираться",
  "words-bug": "Ваши слова о пути бага — как сказаны, без пересказа",
  "note-pool": "Разбор: почему четыре эталона луж красные и что решили сами",
  "flow-bug": "Путь бага от входа до ревью: шаги, передачи, время на шаге",
  "deps-fight": "От кого зависит бой и кто зависит от него — на один шаг",
};
/** Теги документов, которых мало: вместе с тегами эталонов и случаев они режут весь проект поперёк дерева. */
const BOT_DOC_TAGS: Record<string, string[]> = { about: ["процесс"], charter: ["процесс"], "flow-bug": ["процесс"], "words-bug": ["процесс"], rules: ["зависимости"], "deps-fight": ["зависимости"], "note-pool": ["регрессия"], "design-2": ["босс"], "design-18": ["босс"] };

const HOUR = 3_600_000;
/** Слова человека, которыми закреплено, и разговор, где они сказаны. */
const BOT_WORDS: Record<string, [said: string, session: string]> = {
  verdict: ["работу закрывает знаток, а не тот, кто писал", "cto@server"], "not-author": ["проверять должен не автор", "cto@server"],
  "word-design": ["схему решения без моего слова не менять", "cto@server"], "inbox-6h": ["тикет не должен лежать в инбоксе дольше шести часов", "show@server"],
  "down-only": ["зависимости только вниз: игра, решения, основа", "cto@server"], "fight-no-campaign": ["бой про кампанию знать не должен", "show@server"],
  "move-no-fight": ["движение от боя не зависит", "show@server"], "pool-1s": ["в луже дольше секунды стоять нельзя", "cto@server"],
  "out-before-end": ["из зоны удара выходим до его конца", "cto@server"], "fight-90": ["эталоны боя — не ниже девяноста процентов", "cto@server"],
  "words-bug-whole": ["это мои слова — менять нельзя, только уточнять", "show@server"],
  "about-goal": ["мы строим бота, который сам проходит кампанию", "cto@server"], "about-ask": ["не спрашивай меня то, что можешь решить сам", "cto@server"],
  "triage-frame": ["причину показывай кадром, догадки мне не нужны", "cto@server"], "triage-class": ["класс у случая один", "cto@server"],
  "sign-expert": ["свою запись образцом никто не подписывает", "expert@server"], "dodge-red": ["с красным уклонением срез не сдавать", "cto@server"],
};
/** Связи «Бота»: что показывают страницы документов — ссылки на документы и места. */
export function botRefs(): Ref[] {
  return [
    { from: "deps-fight", to: "page/flow-bug" }, ...["campaign", "bosses", "move", "base"].map((p) => ({ from: "deps-fight", to: `at/${p}` })),
    { from: "note-pool", to: "page/deps-fight" }, { from: "note-pool", to: "at/fight/dodge" },
    { from: "words-bug", to: "page/flow-bug" },
  ];
}
/** Закреплённое и предложенное в документах «Бота»: каждая часть живёт в одном документе — уставе, правилах, дизайне, срезе, эталоне. */
export function botParts(T: number, rows: Entity[]): Seed[] {
  const et = rows.filter((e) => e.kind === "etalon" && under("fight", e.place)), ok = et.filter((e) => e.state === "ok").length, pct = Math.round((ok / et.length) * 100);
  const design = (title: string) => rows.find((e) => e.kind === "design" && e.title === title)!.id;
  const s = (id: string, doc: string, held: Held | null, state: Seed["state"], text: string, more: Partial<Seed> = {}): Seed => ({ id, doc, place: rows.find((e) => e.id === doc)!.place, ...(held ? { held } : {}), state, text, at: T - (3 + (id.length * 7) % 40) * DAY, ...more });
  return sourced([
    s("words-bug-whole", "words-bug", null, "ok", "Документ закреплён целиком", { whole: true, at: T - 4 * DAY }),
    // записи, которые человек уже назвал образцом: закреплены целиком
    ...rows.filter((e) => e.kind === "etalon" && e.place === "fight/dodge/area" && e.state === "ok").slice(0, 3).map((e): Seed => ({ id: `et-${e.id}`, doc: e.id, place: e.place, held: "etalon", state: "ok", whole: true, text: "Эта запись — образец: так и должно быть", at: T - 6 * DAY })),
    s("bug-place", "charter", "process", "ask", "Баг без места в коде к кодерам не идёт", { by: "show@server", at: T - 3 * HOUR, then: { note: "устав этого ещё не требует: правит СТО" } }),
    s("verdict", "charter", "process", "ok", "Работа кончается вердиктом знатока, а не кодера", { note: "тикет закрывает только знаток" }),
    s("not-author", "charter", "process", "ok", "Срез проверяет не та сессия, что его писала", { note: "автору в проверке отказ" }),
    s("word-design", "charter", "process", "ok", "Схема решения меняется только с вашего слова", { note: "дизайн без «да» к кодерам не идёт" }),
    s("inbox-6h", "flow-bug", "process", "work", "Тикет лежит в инбоксе не дольше шести часов", { note: "сейчас до 9 ч: груминг раз в сутки" }),
    s("down-only", "rules", "code", "ok", "Системы зависят только вниз: игра → решения → основа", { note: "нарушений нет" }),
    s("fight-no-campaign", "deps-fight", "code", "ok", "Бой не зависит от кампании", { note: "нарушений нет" }),
    s("move-no-fight", "deps-fight", "code", "bad", "Движение не зависит от боя", { note: "move/map → fight/threat: импорт с 26 ноя." }),
    s("boss-api", "deps-fight", "code", "ask", "Боссы ходят в бой только через его API", { by: "show@server", at: T - 26 * HOUR, then: { state: "ok", note: "нарушений нет" } }),
    s("fight-90", design("Бой"), "number", pct < 90 ? "bad" : "ok", "Эталоны боя держат не меньше 90 %", { note: `держит ${pct} %: ${ok} из ${et.length}` }),
    s("one-target", design("Бой: выбор цели"), null, "none", "Цель выбирает один модуль", { note: "проверку пишут кодеры" }),
    s("pool-1s", design("Бой: уклонение"), "etalon", "bad", "Бот не стоит в луже дольше секунды", { note: "эталонов 6, красных 4" }),
    s("out-before-end", design("Бой: уклонение"), "etalon", "ok", "Из зоны удара бот выходит до его конца", { note: "эталонов 16, все держат" }),
    s("flask-55", design("Бой: фляги"), "etalon", "ask", "Флягу здоровья бот пьёт ниже 55 % жизни", { by: "design@server", at: T - 5 * HOUR, then: { note: "эталонов фляг 8: порог пересчитывают", row: { state: "work", note: "срезов 0 из 5" } } }),
    s("flask-out", design("Бой: фляги"), "etalon", "ask", "В зоне удара фляга не пьётся: сначала шаг наружу", { by: "design@server", at: T - 5 * HOUR, then: { note: "эталона ещё нет: запишет знаток", row: { state: "work", note: "срезов 0 из 5" } } }),
    s("path-owner", design("Движение"), "code", "ok", "Путь считает только движение: остальные просят точку", { note: "нарушений нет" }),
    s("no-idle", design("Движение: застревание"), "etalon", "ok", "Без врагов рядом бот не стоит дольше трёх секунд", { note: "эталонов 4, все держат" }),
    s("stuck-back", design("Движение: застревание"), "etalon", "ask", "Застрявший бот сначала отходит назад и только потом ищет обход", { by: "design@server", at: T - 8 * HOUR, then: { note: "эталонов 4: два перезаписывают", row: { state: "work", note: "срезов 0 из 4" } } }),
    s("step-order", design("Кампания: порядок шагов"), "etalon", "ok", "Шаг кампании не начинается, пока не сдан прошлый", { note: "эталонов 28" }),
    s("one-tick", design("Основа: уровни решений"), "etalon", "ok", "Одно решение на кадр игры: чтение, решение, команда", { note: "эталонов 8, все держат" }),
    s("exec-only", design("Основа: канал команд"), "code", "ok", "Команды в игру шлёт только исполнитель", { note: "нарушений нет" }),
    s("signed", design("Проверка"), "process", "ok", "Эталон без подписи знатока в приёмку не идёт", { note: "приёмка отказывает" }),
    s("about-goal", "about", null, "none", "Проект — бот, который проходит кампанию игры без человека"),
    s("about-ask", "about", null, "none", "Вопрос человеку — только когда без ответа работа стоит"),
    s("about-number", "about", null, "ask", "Сдавая работу, назови одно число: что было и что стало", { by: "cto@server", at: T - 7 * HOUR }),
    s("about-tools", "about", null, "ask", "Все инструменты игрока: разбор, решение и дизайн в бою, движении и прохождении отвечают на вопрос «чем живой игрок решил бы это здесь» по всему набору, а не по одной оси — умения, фляги, уклонение, место, предметы, свитки порталов, выход в город и возврат", { by: "cto@server", at: T - 6 * HOUR }),
    s("triage-frame", "triage", "process", "ok", "Причину называет кадр записи, а не догадка: без кадра причина не пишется", { note: "тикет без кадра знаток возвращает" }),
    s("triage-class", "triage", null, "none", "У случая один класс из словаря разбора"),
    s("triage-repeat", "triage", "process", "ask", "Повтор закрытого случая — новый тикет знатоку, а не кодеру", { by: "cto@server", at: T - 5 * HOUR, then: { note: "устав этого ещё не требует: правит СТО" } }),
    s("sign-expert", "sign-etalon", "process", "ok", "Запись подписывает знаток, а не её автор", { note: "автору в подписи отказ" }),
    s("dodge-red", "dodge-check", "etalon", "work", "Срез боя не сдаётся с красным эталоном уклонения", { note: "красных 4: сводят" }),
    ...etalonAsks(rows, T, "expert@server"),
  ], BOT_WORDS);
}
/** Свободная часть главных документов «Бота» — в их версии для агента: что агенты решили сами и как документ построен. */
export function botFree(rows: Entity[]): Record<string, string[]> {
  const design = (title: string) => rows.find((e) => e.kind === "design" && e.title === title)!.id;
  return {
    charter: [
      "Путь работы: инбокс → груминг → кодеры → проверка → знаток. Карточки ролей и порядок передачи СТО меняет сам.",
      "Груминг идёт раз в сутки: частоту подбираем по числу тикетов в инбоксе.",
      "Кодеров на срез — до четырёх; число меняем по длине очереди.",
    ],
    rules: ["Слои: игра (кампания, боссы, бой, вещи) → решения (движение, сила персонажа) → основа. Кто в каком слое, решают кодеры."],
    about: ["Код бота — папка `bot/`, проверка — `verify/`. Стенд поднимает `node tools/stand.mjs`.", "Журнал заходов лежит в общей истории флота; запись случая открывает `node tools/render.mjs <случай>`."],
    ...Object.fromEntries(BOT_SKILLS.map(([id, , , , work]) => [id, work])),
    "flow-bug": ["Показывает путь бага от входа до ревью: шаги, что передаётся между ними и сколько тикет лежит на каждом.", "Собрано из устава проекта 5b1e0c7 и тикетов за 7 дней."],
    "deps-fight": ["Показывает, от кого зависит бой и кто зависит от него, — на один шаг.", "Собрано из графа импортов на ревизии 083fb20; число на стрелке — вызовов через границу."],
    "note-pool": [
      "Четыре эталона луж из шести красные с 26 ноября. Причина одна: бот дочитывает умение и только потом уходит.",
      "## Что видно в записях\n\n| Эталон | В луже | Что делал |\n|---|---|---|\n| упор в огонь | 2,4 с | дочитывал «Ледяной залп» |\n| вход в огонь | 2,1 с | дочитывал «Ледяной залп» |\n| стоянка у лёд | 1,8 с | ждал флягу |\n| обход через огонь | 1,6 с | шёл через лужу к цели |",
      `Закреплено одно: **бот не стоит в луже дольше секунды** — в дизайне [Бой: уклонение](page/${design("Бой: уклонение")}). Как этого добиться, там не сказано.`,
      "## Что решили сами",
      "Умение прерывается, если бот стоит в луже: потеря урона меньше потери жизни.",
      "Путь к цели считает лужу стеной, пока она горит.",
      "Фляга в луже не пьётся: сначала шаг наружу.",
      "## Что дальше\n\nСрез 4б у кодеров, два эталона перезаписывает знаток. Кого заденет правка пути — на срезе [Кто зависит от боя](page/deps-fight), место — [Уклонение](at/fight/dodge).",
    ],
    [design("Бой: уклонение")]: ["Зону удара берём из карточки удара, запас на выход — полметра. Запас выбрали сами: эталоны держат.", "Умение прерывается, если бот стоит в зоне: потеря урона меньше потери жизни."],
    [design("Бой: фляги")]: ["Порог взят из записей сильного игрока: ниже него смерть наступает за два удара.", "Флягу маны пьём по остатку на одно умение — это решаем сами."],
    [design("Движение: застревание")]: ["Застревание считаем по пути: меньше метра за две секунды."],
  };
}
/** Рисунок секции — «нельзя / можно»: им сессия заменяет текст, когда человек просит перерисовать. DRAWN — секции, которые
 *  нарисованы с самого начала; остальные стоят текстом. */
export const BOT_PICS: Record<string, [no: string, yes: string]> = {
  "about-number": ["«Стало лучше», «ускорил», «почти готово»", "«Красных эталонов боя: 9 → 4»"],
  "about-tools": ["Разбор по одной оси: только умения", "Весь набор игрока: умения, фляги, уклонение, место, предметы, порталы, город"],
  "flask-55": ["Жизни 40 % — бот ждёт конца умения", "Жизни 54 % — фляга сразу"],
  "flask-out": ["Фляга в зоне удара: бот пьёт и стоит", "Шаг наружу, затем фляга"],
  "stuck-back": ["Застрял — сразу ищет обход и упирается снова", "Шаг назад, затем обход"],
  "triage-repeat": ["Повтор закрытого случая — тикет кодеру", "Повтор закрытого случая — тикет знатоку"],
};
export const BOT_DRAWN = ["flask-55", "stuck-back", "triage-repeat"];
/** Срез после слов человека «повторы должны отсеиваться до триажа»: роль перерисовала страницу и вписала в срез два предложения. */
export const BOT_REDRAW: Record<string, { page: string; add: (T: number) => Seed[] }> = {
  "flow-bug": {
    page: page("flow.html", { site: "bot", page: "flow-bug", flow: "bug2" }),
    add: (T) => [
      { id: "dedupe-first", doc: "flow-bug", place: "", held: "process", state: "ask", text: "Повтор открытого бага дописывается в него заметкой, а не новым тикетом", by: "show@server", at: T, then: { note: "роли «Дедуп» в уставе ещё нет: правит СТО" } },
      { id: "dedupe-before", doc: "flow-bug", place: "", state: "ask", text: "К кодерам баг идёт только после дедупа", by: "show@server", at: T, then: { note: "проверку пишет СТО" } },
    ],
  },
};

/* ===== Switchboard ===== */
export const SB_KINDS: KindDef[] = [
  { name: "charter", title: "Устав", one: "устав", about: "Правила репозитория и путь изменения до прода" },
  { name: "rules", title: "Правила", one: "правила", about: "Закреплённое о части системы" },
  { name: "design", title: "Дизайны", one: "дизайн", about: "Решение, принятое до кода", states: { ok: "на проде", work: "в работе", ask: "ждёт «делай»", none: "черновик" } },
  { name: "view", title: "Срезы", one: "срез", about: "Взгляд на проект, нарисованный по просьбе человека" },
  { name: "skill", title: "Скилы", one: "скил", about: "Как сессии проекта делают повторяющуюся работу" },
  { name: "feature", title: "Фичи", one: "фича", about: "Что человек может сделать или увидеть" },
  { name: "test", title: "Эталоны", one: "эталон", about: "Свойство части на зафиксированном входе", many: true, states: { ok: "зелёный", bad: "красный", none: "чьё: код" } },
];
const SB_TREE: Array<[place: string, id: string, title: string, note?: string]> = [
  ["", "web", "Страница", "Пульт и телефон: показывает флот человеку и шлёт его запросы"], ["", "services", "Службы", "Worker без состояния: запросы флота, записи и файлы модулей"],
  ["", "platform", "Платформа", "Объекты флота и машины: люди, пропуска, сокеты, доставка кадров"], ["", "host", "Host", "Один на машину: единственная точка к сессиям Claude"],
  ["", "protocol", "Договор", "Общий язык: конверт кадра, адреса, имена запросов и их поля"], ["", "keeper", "Keeper", "Служба ОС: держит Host и процессы, сама ничего не решает"],
  ["", "tools", "Инструменты", "Сборка, выкладка, гейт и живые проверки"], ["", "system", "Система", "Что человек может сделать и увидеть"],
  ["host", "core", "ядро"], ["host", "chat", "chat"], ["host", "work", "work"], ["host", "accounts", "accounts"], ["host", "files", "files"], ["host", "proxy", "proxy"],
  ["services", "workshop", "workshop"], ["services", "mcp", "mcp"], ["services", "sites", "sites"], ["services", "reach", "reach"], ["services", "archive", "archive"], ["services", "keys", "keys"],
  ["web", "screens", "экраны"], ["web", "shell", "оболочка"], ["web", "lib", "общее"],
  ["platform", "fleet", "объект флота"], ["platform", "machine", "объект машины"],
  ["tools", "gate", "гейт"], ["tools", "box", "коробка"], ["tools", "live", "живой список"], ["tools", "deploy", "выкладка"],
];
const SB_DESIGNS: Array<[string, string, EntityState]> = [
  ["Мастерская", "services/workshop", "ok"], ["Доски и тикеты", "services/workshop", "ok"], ["Побудки ролей", "services/workshop", "ok"], ["Панель работы", "services/workshop", "ok"], ["Сайты флота", "services/sites", "ok"],
  ["Экран «Мастерская»", "web/screens", "ok"], ["Низ разговора", "web/screens", "ok"], ["Вложенные сессии сворачиваются", "web/screens", "ok"], ["Ошибки на виду", "web", "ok"], ["Документы и закреплённое", "web", "ask"],
  ["Аккаунты и модели", "host/accounts", "ok"], ["Два запаса недели", "host/accounts", "ok"], ["Свободная смена модели", "host/proxy", "ok"], ["Рычаг аккаунта", "host/accounts", "ok"], ["Файлы сессии", "host/files", "ok"], ["Память флота", "host", "ok"],
  ["Сжатие при простое", "host/chat", "ask"], ["Откат разговора", "host/chat", "ask"], ["Совет одной сессией", "host", "ask"], ["Голос в сессиях", "services", "ask"],
  ["Связь сессий и знание о флоте", "protocol", "ok"], ["ChatGPT в сессиях флота", "host/proxy", "ok"],
  ["Быстрый путь в прод", "tools/deploy", "ok"], ["Флот в коробке", "tools/box", "ok"], ["Проверка всех систем", "tools/box", "ok"], ["Тесты без случайности", "tools/live", "ok"], ["Идентификация", "platform/fleet", "none"],
];
export const SB_PLACES = places(SB_TREE);
export function sbRows(T: number): Entity[] {
  const r = rng(23), out: Entity[] = [];
  SB_DESIGNS.forEach(([t, place, st], i) => { const state: EntityState = st === "ask" ? "none" : st; out.push({ id: `design-${i + 1}`, place, kind: "design", title: t, state, at: T - (27 - i) * DAY, page: page("page.html", { site: "sb", page: `design-${i + 1}`, kind: "Дизайн", title: t, state, place }), note: null, made: { from: "docs/designs", by: "show@laptop", commit: "32a02bc" } }); });
  const per: Record<string, number> = {
    "services/workshop": 74, "services/mcp": 31, "services/sites": 38, "services/reach": 29, "services/archive": 36, "services/keys": 28,
    "host/core": 118, "host/chat": 61, "host/work": 44, "host/accounts": 39, "host/files": 23, "host/proxy": 28,
    "web/screens": 214, "web/shell": 63, "web/lib": 55, protocol: 41, "platform/fleet": 33, "platform/machine": 25, keeper: 37, "tools/gate": 19, "tools/box": 21, "tools/live": 14, "tools/deploy": 10,
  };
  let n = 0;
  for (const [place, count] of Object.entries(per))
    for (let i = 1; i <= count; i++) {
      const state = pickState(r, [["ok", 0.955], ["bad", 0.005], ["none", 0.04]]), t = `${place.split("/").pop()} · эталон ${i}`;
      out.push({ id: `test-${++n}`, place, kind: "test", title: t, tags: [state === "none" ? "чьё: код" : "слово пользователя", ...(r() < 0.07 ? ["штатная остановка"] : [])], state, page: page("page.html", { site: "sb", kind: "Эталон", title: t, state, place }), note: state === "bad" ? "красный на последнем слиянии" : null, made: { from: `${place.replace("/", "/src/")}`, by: "tools/test/run.mjs", commit: "32a02bc" } });
    }
  out.push(
    { id: "charter", place: "", kind: "charter", title: "Устав репозитория", state: "ok", at: T - 2 * DAY, page: page("flow.html", { site: "sb", page: "charter", flow: "sbcharter" }), made: { from: "CLAUDE.md", by: "arch@laptop", commit: "32a02bc" } },
    ...[["host", "Host"], ["platform", "Платформа"], ["platform/machine", "объект машины"], ["keeper", "Keeper"], ["services", "Службы"], ["tools", "Инструменты"], ["protocol", "Договор"]].map(([place, title]) => rulesRow("sb", place!, title!, T - 12 * DAY)),
  );
  for (const [id, title, tag] of SB_FEATURES) out.push({ id, place: "system", kind: "feature", title, state: "none", ...(tag ? { tags: [tag] } : {}), at: T - 3 * DAY, page: page("page.html", { site: "sb", page: id, title }) });
  out.push({ id: "deliver", place: "", kind: SKILL, title: "Довести до прода", about: "Доводит принятое до конца: код с проверкой, слияние, выкладка CI, второй проход. Бери на «делай» после принятого дизайна.", state: "ok", rev: 3, at: T - 3 * DAY, page: page("skill.html", { site: "sb", page: "deliver" }), made: { from: "устав репозитория", by: "arch@laptop" } });
  out.push({ id: "flow-request", place: "", kind: VIEW, title: "Как запрос идёт от страницы до сессии", state: "ok", at: T - 2 * DAY, page: page("flow.html", { site: "sb", page: "flow-request", flow: "request" }), made: { from: "код", by: "show@laptop", commit: "32a02bc" } });
  return dress(out, SB_ABOUT, { charter: ["процесс"], "flow-request": ["зависимости"] });
}
/** Фичи: имя записи — из таблицы «действие → фича», слова придуманы. */
const SB_FEATURES: Array<[id: string, title: string, tag?: string]> = [
  ["talk-input", "Сообщение сессии"], ["questions", "Ответ на вопрос"], ["session-open", "Новая сессия"], ["model-switch", "Смена модели"], ["rewind", "Откат разговора"], ["fork", "Копия разговора"],
  ["voice", "Голос"], ["spend", "Расход"], ["telegram", "Telegram", "держим"], ["work-list", "Список сессий"],
];
/** Счёт действий для них — числа придуманы. own — только свои. */
export function useOf(T: number, me: string, own: boolean): UseRow[] {
  const none = { stuck: 0, refused: 0, again: 0, slow: 0, left: 0 }, last = T - 2 * 3_600_000, anya = "~anya@example.com";
  const by = (person: string, n: number, days: number, phone = 0) => ({ person, n, days, phone, last });
  const all: UseRow[] = [
    { page: "talk-input", sign: "ok", ...none, stuck: 3, refused: 3, stuckAt: last, people: [by(me, 1840, 21, 412), by(anya, 96, 9, 96)] }, { page: "questions", sign: "ok", ...none, people: [by(me, 44, 14, 20)] },
    { page: "session-open", sign: "stuck", ...none, stuck: 7, refused: 4, left: 3, stuckAt: T - 26 * 3_600_000, people: [by(me, 21, 12)] }, { page: "model-switch", sign: "ok", ...none, stuck: 1, again: 1, stuckAt: T - 5 * DAY, people: [by(me, 51, 13, 4)] },
    { page: "rewind", sign: "stuck", ...none, stuck: 3, refused: 1, slow: 2, stuckAt: T - 3 * DAY, people: [by(me, 6, 3), by(anya, 1, 1, 1)] }, { page: "work-list", sign: "ok", ...none, people: [by(me, 320, 22, 60), by(anya, 41, 11, 41)] },
    { page: "doors", sign: "ok", ...none, people: [by(me, 620, 27)] }, { page: "bosses", sign: "stuck", ...none, stuck: 9, refused: 9, stuckAt: last, people: [by(me, 24, 8)] }, { page: "windows", sign: "ok", ...none, people: [by(me, 7, 4, 3)] },
    ...["fork", "voice", "spend", "telegram", "aim"].map((page): UseRow => ({ page, sign: "none", ...none, people: [] })),
  ];
  return own ? all.map((r) => { const people = r.people.filter((p) => p.person === me); return people.length ? { ...r, people } : { page: r.page, sign: "none", ...none, people }; }) : all;
}
const SB_ABOUT: Record<string, string> = {
  charter: "Правила репозитория и путь изменения от слова человека до прода",
  "flow-request": "Путь запроса от страницы до сессии Claude: части и что идёт между ними",
};
const SB_WORDS: Record<string, [said: string, session: string]> = {
  contract: ["части пользуются друг другом только через контракт", "arch@laptop"], "one-owner": ["у каждого понятия один владелец", "arch@laptop"],
  "ci-only": ["на флот выкладывает только CI, очередь одна", "arch@laptop"], "prod-word": ["прод — только по моему слову", "arch@laptop"],
  "single-point": ["наш контроллер должен стать точкой", "arch@laptop"], limits: ["у всех операций должен быть лимит и штатная остановка", "arch@laptop"],
};
/** Закреплённое и предложенное в документах Switchboard: устав репозитория, правила частей, дизайны, что ждут «делай». */
export function sbParts(T: number, rows: Entity[]): Seed[] {
  const design = (title: string) => rows.find((e) => e.kind === "design" && e.title === title)!.id;
  const s = (id: string, doc: string, held: Held | null, state: Seed["state"], text: string, more: Partial<Seed> = {}): Seed => ({ id, doc, place: rows.find((e) => e.id === doc)!.place, ...(held ? { held } : {}), state, text, at: T - (5 + (id.length * 5) % 30) * DAY, ...more });
  // «делай» дизайну — слово на его предложенных частях: закреплённое уходит в работу
  const go = (note: string) => ({ by: "show@laptop", at: T - 6 * 3_600_000, then: { note, row: { state: "work" as const, note: null } } });
  return sourced([
    s("web-via-services", "charter", "code", "ask", "Страница не ходит в платформу мимо служб", { by: "show@laptop", at: T - 2 * DAY, then: { state: "ok", note: "гейт импортов: нарушений нет" } }),
    s("contract", "charter", "code", "ok", "Части пользуются друг другом только через контракт", { note: "гейт импортов: мимо контракта сборка падает" }),
    s("one-owner", "charter", "code", "ok", "У каждого понятия один владелец", { note: "реестр модулей: двое — Host не стартует" }),
    s("ci-only", "charter", "process", "ok", "На флот выкладывает только CI", { note: "с компьютера сессии на флот ничего не идёт" }),
    s("prod-word", "charter", "process", "ok", "Прод — только по слову человека", { note: "ручной запуск выкладки" }),
    s("no-compat", "charter", null, "none", "Обратной совместимости и кодовых миграций нет"),
    s("single-point", rulesId("host"), "code", "ok", "Host — единственная точка к сессиям", { note: "с процессом claude говорит только SDK Host" }),
    s("limits", rulesId("host"), "etalon", "ok", "У каждой операции есть лимит и штатная остановка", { note: "эталонов остановки 41, все зелёные" }),
    s("no-modules", rulesId("platform"), "code", "ok", "Платформа не знает модулей", { note: "запрос пересылается как есть" }),
    s("no-disk", rulesId("platform/machine"), "code", "ok", "Объект машины не пишет на диск", { note: "roster — из живых соединений" }),
    s("keeper", rulesId("keeper"), null, "none", "Keeper ничего не решает"),
    s("stateless", rulesId("services"), null, "none", "Worker служб — без состояния"),
    s("signal", rulesId("tools"), "code", "ok", "Тест ждёт сигнал системы, а не время", { note: "гейт: таймер в проверке не проходит" }),
    s("say-human", rulesId("protocol"), "code", "ok", "Закрепляет только человек", { note: "сессии — отказ no_word" }),
    s("docs-own", design("Документы и закреплённое"), null, "ask", "Закреплённое живёт в самом документе: отдельного списка нет", go("ждёт реализации")),
    s("docs-two", design("Документы и закреплённое"), null, "ask", "У документа два вида: страница и суть текстом", go("ждёт реализации")),
    s("idle-compact", design("Сжатие при простое"), "etalon", "ask", "Простаивающую сессию Host сжимает сам на 54-й минуте", go("эталона ещё нет")),
    s("idle-quiet", design("Сжатие при простое"), "etalon", "ask", "Ход без ответа не зовёт человека", go("эталона ещё нет")),
    s("rewind-same", design("Откат разговора"), "etalon", "ask", "Откат разговора идёт в том же окне", go("эталона ещё нет")),
    s("council-one", design("Совет одной сессией"), null, "ask", "Совет трёх моделей — одна сессия с несколькими ведомыми", go("ждёт реализации")),
    s("voice-worker", design("Голос в сессиях"), "etalon", "ask", "Голос распознаёт служба, сессия получает текст", go("эталона ещё нет")),
  ], SB_WORDS);
}
/** Свободная часть главных документов Switchboard — в их версии для агента. */
export const SB_FREE: Record<string, string[]> = {
  deliver: ["## Шаги\n1. Код со своей проверкой.\n2. PR и проверка в CI.\n3. Слияние — выкладка на тестовый флот.\n4. Второй проход: дизайн против результата."],
  charter: ["Пояснения под закреплённым агент уточняет сам, пока суть не меняется.", "Раскладку папок и имена модулей решает архитектор."],
  "flow-request": ["Показывает путь запроса от страницы до сессии Claude: части и что идёт между ними.", "Собрано из договора и манифестов частей, ревизия 32a02bc."],
};
