// Мок: два разных проекта в настоящем размере — чтобы документы проверялись не на игрушке и не на одном проекте.
// «Бот»: 13 систем, под ними группы до третьего уровня, устав, правила, 26 дизайнов, срезы, 144 эталона, 189 случаев, 12 отрезков пути
// (размеры — как у живого проекта-бота). Switchboard: 7 частей и их модули, устав, правила частей, 27 дизайнов, 1081 эталон-тест.
// Виды документов и слова их состояний у проектов разные: их называет устав
// каждого проекта, страница о них заранее ничего не знает. У каждого документа — визуальная страница (web/public/mock-site).
// Секции документа лежат здесь (Sect); остальной текст: у главных документов он написан (botFree, SB_FREE), у сотен — складывается по виду (freeOf).
import { type KindDef, type MemoryAim, type MemoryDoc, type PlaceDef, type Ref, type TagDef, type UseRow } from "@sb/protocol";

/** Виды устава обоих проектов, которыми пользуется рабочая сессия мока: срез она рисует по просьбе человека, правила места —
 *  когда сказанное не ложится ни в один документ. Платформа этих имён не знает: это слова устава. */
export const VIEW = "view";
export const RULES = "rules";

/** Чем кончилась проверка, которую рисует страница-образец. */
type Mark = "ok" | "bad" | "work" | "ask" | "none";
/** Запись в моке: строка реестра памяти; made — откуда она взялась и кем положена: из этого складывается первая строка журнала. */
export type Entity = Omit<MemoryDoc, "rev" | "hash"> & { rev?: number; state?: Mark; made?: { from: string; by: string; commit?: string }; note?: string | null };
/** Секция документа в моке — одна строка; pic — рисунок «нельзя / можно». */
export type Sect = { id: string; doc: string; text: string; pic?: [no: string, yes: string] };
/** Правила места — документ о месте, у которого нет другого; pic — картинка его страницы. */
export const rulesId = (place: string) => (place ? `rules-${place.replaceAll("/", "-")}` : "rules");
export const rulesRow = (site: string, place: string, title: string, at: number, pic?: string): Entity => {
  const id = rulesId(place), name = place ? `Правила: ${title}` : "Правила проекта";
  return { id, place, kind: RULES, title: name, about: "Как принято в этом месте", rev: 1, at, page: `../doc.html?${new URLSearchParams({ site, page: id, title: name, ...(pic ? { pic } : {}) })}` };
};
/** Что есть в «Арене»: записи под областями карты — с кодом, который держат, нарисованной страницей и новым за неделю. Слова придуманы, имена — из таблицы
 *  «действие → фича»: счёт пользования есть только у них. */
export const arenaFeats = (T: number): Entity[] => ([
  ["work-list", "move/doors", "Проход через двери", "Дверь арены входит в путь, когда она открыта", ["bot/Falcon.Move/Doors.cs"], "дверь на Валах поместья бот больше не ждёт"],
  ["chest", "move", "Сундуки по дороге", "Открывает сундук и дожидается добычи", ["bot/Falcon.Move/Chest.cs"]],
  ["fork", "fight", "Выбор цели", "Кого бить первым и куда стрелять", ["bot/Falcon.Fight/Target.cs", "fight/*.sql"]],
  ["rewind", "fight", "Карточки боссов", "Что умеет босс и как от этого уйти", ["bot/Falcon.Fight/Hazards.cs"], "у Лахланна кувырок больше не ведёт в стену"],
  ["questions", "farm", "Окна фермы", "Сколько окон играет и почему остальные стоят", ["tools/windows.mjs"]],
  ["frames", "farm", "Кадры боя", "Запись боя для разбора", ["bot/Falcon.Record/"]],
] as Array<[id: string, place: string, title: string, about: string, code: string[], news?: string]>).map(([id, place, title, about, code, news], i) => ({
  id, place, kind: "feature", title, about, rev: 1, at: T - (i + 2) * DAY, code, ...(i < 4 ? { drawn: T - DAY, page: `../doc.html?${new URLSearchParams({ site: "arena", page: id, title, pic: "layers" })}` } : {}), ...(news ? { news: { at: T - 2 * DAY, text: news } } : {}),
}));
/** Запись о самой области «Бой»: её страница — сцена для карты. */
export const arenaPlace = (T: number): Entity => ({ id: "fight", place: "fight", kind: "feature", title: "Бой", about: "Как бот бьётся и чем бьёт", rev: 1, at: T - DAY, drawn: T - DAY, page: `../doc.html?${new URLSearchParams({ site: "arena", page: "fight", title: "Бой", pic: "layers", scene: "1" })}` });
/** Сцена по договору карты: рамка 1200×900, у предмета — чья запись (data-part), где стоит (data-at: x y r), порядок обхода (data-n) и что значит (data-tip). */
export const ARENA_SCENE = `<!doctype html><title>Бой</title><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900" aria-label="щит стоит против стрелы"><g data-tip="Земля арены"><path d="M60 760Q600 640 1140 760L1140 860L60 860Z" fill="var(--art-land)" stroke="var(--art-ink)" stroke-width="3"/></g><g data-part="page/rewind" data-at="380 440 190" data-n="1" data-tip="Щит: на нём записано, что умеет босс"><path d="M240 280L380 230L520 280Q520 560 380 650Q240 560 240 280Z" fill="var(--art-steel)" stroke="var(--art-ink)" stroke-width="5"/><path class="d2" d="M380 270L380 610" stroke="var(--art-ice)" stroke-width="6"/></g><g data-part="page/fork" data-at="840 440 100" data-n="2" data-tip="Стрела выбирает, кого бить первым"><path d="M740 440L920 440M880 400L930 440L880 480" fill="none" stroke="var(--art-sand)" stroke-width="16"/></g></svg>`;
/** Дизайны «Арены», чью схему одобрил человек: область, запись и то, чего ещё нет. */
const AIMED: Array<[id: string, title: string, place: string, page: string | undefined, say: string]> = [
  ["d-fight", "Дизайн: бой без смертей", "fight", undefined, "бой без смертей на любой карте"],
  ["d-target", "Дизайн: выбор цели", "fight", "fork", "сперва тот, кто бьёт издалека"],
  ["d-loot", "Дизайн: добыча сама", "farm", "loot", "добыча сама ложится в сундук"],
];
export const arenaDesigns = (T: number): Entity[] => AIMED.map(([id, title, , , say], i) => ({ id, place: "", kind: "design", title, about: say, at: T - (i + 3) * DAY, page: `../doc.html?${new URLSearchParams({ site: "arena", page: id, title, pic: "layers" })}` }));
export const arenaAims = (T: number): MemoryAim[] => AIMED.map(([doc, , place, page, say], i) => ({ doc, place, ...(page ? { page } : {}), at: T - (i + 3) * DAY, say }));
/** Что это за документ — одной строкой: из имён и описаний складывается оглавление для агента. У сотен документов строка складывается по виду. */
const aboutOf = (e: Entity): string =>
  e.kind === "etalon" ? `Запись игры и «должно» знатока: ${shouldOf(e.place)}`
  : e.kind === "case" ? "Случай из захода: что бот сделал не так"
  : e.kind === "leg" ? "Время бота на отрезке к времени сильного игрока"
  : e.kind === "test" ? "Свойство части на её зафиксированном входе"
  : e.kind === "design" ? `Решение по «${e.title}»: как надо и из каких срезов состоит`
  : e.kind === RULES ? "Как принято в этом месте"
  : `Показывает: ${e.title.charAt(0).toLowerCase()}${e.title.slice(1)}`;
/** Каждому документу — описание, версия и теги через весь проект; lacks — каких блоков, обязательных для вида, на странице нет. */
const dress = (rows: Entity[], about: Record<string, string>, tags: Record<string, string[]>, lacks: Record<string, string[]> = {}): Entity[] => rows.map((e) => ({
  ...e, about: about[e.id] ?? e.about ?? aboutOf(e), rev: e.rev ?? 1,
  ...(tags[e.id] ? { tags: [...(e.tags ?? []), ...tags[e.id]!] } : {}), ...(lacks[e.id] ? { notes: lacks[e.id]!.map((block) => ({ sign: "блок", text: `нет блока ${block}`, block })) } : {}),
}));
/** Места проекта — список устава: путь, имя и одна строка, что это. */
const places = (tree: Array<[place: string, id: string, title: string, note?: string]>): PlaceDef[] => tree.map(([place, id, title, note]) => ({ path: place ? `${place}/${id}` : id, title, ...(note ? { about: note } : {}) }));
/** Слова «должно» у эталона — по месту: те же, что рисует его страница. */
const shouldOf = (place: string) => (place.endsWith("/pool") ? "бот не стоит в луже дольше секунды" : place.includes("dodge") ? "из зоны удара бот выходит до его конца" : place.startsWith("fight") ? "цель — ближайший враг, который бьёт по боту" : "бот доходит до цели по прямому пути и не возвращается по пройденному");
/** Свободная часть версии для агента по виду документа — у сотен документов её никто не писал руками. */
export function freeOf(e: Entity): string[] {
  const src = e.made ? [`Запись — \`${e.made.from}\`, картинку из неё строит \`${e.made.by}\`.`] : [];
  // ход записи — строками: из них карта рисует его схемой
  if (e.id === "rewind") return ["## Как уходит от удара\n1. Босс замахнулся. Карточка узнаёт удар по первому кадру. (код: bot/Falcon.Fight/Hazards.cs · read)\n2. Удар знаком?\n   - нет → отходит назад. Запись уходит на разбор.\n   - да → шаг 3: карточка говорит, куда.\n3. [Выбирает сторону](#side). Туда, где нет стены.\n4. Бьёт в ответ. Пока босс не готов.", "## Куда отойти {#side}\n1. Меряет место за спиной. До стены и до зоны.\n2. Берёт свободную сторону. Обе заняты — кувырок сквозь удар."];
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
const pickState = (r: () => number, share: Array<[Mark, number]>): Mark => {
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
  { name: "rules", title: "Правила", one: "правила", about: "Как принято в этом месте" },
  { name: "source", title: "Источники", one: "источник", about: "Слова человека как сказаны" },
  { name: "design", title: "Дизайны", one: "дизайн", about: "Решение, принятое до кода" },
  { name: "etalon", title: "Эталоны", one: "эталон", about: "Запись игры и то, как в ней должно быть" },
  { name: "view", title: "Срезы", one: "срез", about: "Взгляд на проект, нарисованный по просьбе человека" },
  { name: "skill", title: "Скилы", one: "скил", about: "Как сессии проекта делают повторяющуюся работу" },
  { name: "case", title: "Случаи", one: "случай", about: "Что бот сделал не так в заходе" },
  { name: "leg", title: "Отрезки", one: "отрезок", about: "Время бота на отрезке пути" },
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
    const state: Mark = ASK.has(t) || t === "Эндгейм" ? "none" : pickState(r, [["ok", 0.78], ["work", 0.22]]);
    out.push({
      id: `design-${i + 1}`, place, kind: "design", title: t, state, at: T - Math.floor(r() * 20) * DAY, page: page("page.html", { site: "bot", page: `design-${i + 1}`, kind: "Дизайн", title: t, state, place }),
      note: state === "work" ? `срезов ${1 + Math.floor(r() * 4)} из ${5 + Math.floor(r() * 4)}` : null, made: { from: `design/${place.split("/")[0]}.md`, by: "design@server", commit: "083fb20" },
    });
  });
  // эталоны и случаи: размер по местам — как у живого проекта; картинку эталона строит код проекта из записи игры
  const fill = (kind: string, word: string, per: Record<string, number>, share: Array<[Mark, number]>, notes: Partial<Record<Mark, string[]>>) => {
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
    const state: Mark = i === 9 ? "none" : q < 0.5 ? "bad" : "ok";
    out.push({ id: `leg-${i + 1}`, place: i % 3 === 2 ? "campaign/act1" : "move/path", kind: "leg", title: t, state, at: T - Math.floor(r() * 3) * DAY, page: "../bot-move/index.html", note: state === "none" ? "эталон не записан" : `бот ${Math.round(71 / q)} с · эталон 71 с`, made: { from: "журнал заходов · запись сильного игрока", by: "tools/legs.mjs", commit: "083fb20" } });
  });
  // новые записи боя: ждут слова человека — образец это или нет
  for (const e of [...out.filter((x) => x.kind === "etalon" && x.place === "fight/threat").slice(0, 3), ...out.filter((x) => x.kind === "etalon" && x.place === "fight/dodge/beam").slice(0, 2)]) Object.assign(e, { state: "none", note: "новая запись", at: T - 5 * 3_600_000, page: e.page!.replace(/state=[a-z]+/, "state=ok").replace(/&note=[^&]*/, "") });
  // документы, которых мало: устав, правила, срезы. Страницу рисует агент (.html) или пульт по данным (.json)
  out.push(
    { id: "charter", place: "", kind: "charter", title: "Устав проекта", at: T - 4 * DAY, page: page("flow.html", { site: "bot", page: "charter", flow: "charter" }), made: { from: "workshop.json · карточки ролей", by: "cto@server", commit: "5b1e0c7" } },
    rulesRow("bot", "", "", T - 9 * DAY, "layers"),
    { id: "words-bug", place: "", kind: "source", title: "Как должен идти баг: слова 26 ноя.", at: T - 4 * DAY, page: page("words.html", { site: "bot", page: "words-bug" }), made: { from: "голосовая заметка 26 ноя.", by: "show@server" } },
    { id: "note-pool", place: "fight/dodge/pool", kind: VIEW, title: "Почему лужи красные", at: T - 20 * 3_600_000, page: page("note.html", { site: "bot", page: "note-pool" }), made: { from: "эталоны луж · журнал заходов", by: "cto@server", commit: "083fb20" } },
    { id: "flow-bug", place: "", kind: VIEW, title: "Как баг идёт от входа до ревью", at: T - 3 * 3_600_000, page: page("flow.html", { site: "bot", page: "flow-bug", flow: "bug" }), made: { from: "устав проекта · тикеты за 7 дней", by: "show@server", commit: "5b1e0c7" } },
    { id: "deps-fight", place: "fight", kind: VIEW, title: "Кто зависит от боя", at: T - 26 * 3_600_000, page: page("deps.html", { site: "bot", page: "deps-fight", place: "fight" }), made: { from: "код", by: "show@server", commit: "083fb20" } },
    // «О проекте» — обычный документ корня: его получает каждая сессия проекта в системном промпте
    { id: "about", place: "", kind: RULES, title: "О проекте", rev: 3, at: T - 6 * DAY, page: `../doc.html?${new URLSearchParams({ site: "bot", page: "about", title: "О проекте" })}`, made: { from: "слова человека", by: "cto@server" } },
    // скилы — документы вида с пометкой skill: сессии проекта получают их как «docs:имя»
    ...BOT_SKILLS.map(([id, place, title, , , rev], i): Entity => ({ id, place, kind: SKILL, title, state: "ok", rev, at: T - (2 + i * 3) * DAY, page: page("skill.html", { site: "bot", page: id }), made: { from: "слова человека · разборы за ноябрь", by: "cto@server" } })),
  );
  // дизайны несут тег своей системы: по нему их получает сессия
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

/** Связи «Бота»: что показывают страницы документов — ссылки на документы и места. */
export function botRefs(): Ref[] {
  return [
    { from: "deps-fight", to: "page/flow-bug" }, ...["campaign", "bosses", "move", "base"].map((p) => ({ from: "deps-fight", to: `at/${p}` })),
    { from: "note-pool", to: "page/deps-fight" }, { from: "note-pool", to: "at/fight/dodge" },
    { from: "words-bug", to: "page/flow-bug" },
  ];
}
/** Секции документов «Бота»: каждая живёт в одном документе — уставе, правилах, дизайне, срезе. */
export function botSects(rows: Entity[]): Sect[] {
  const design = (title: string) => rows.find((e) => e.kind === "design" && e.title === title)!.id;
  return [
    { id: "bug-place", doc: "charter", text: "Баг без места в коде к кодерам не идёт" },
    { id: "verdict", doc: "charter", text: "Работа кончается вердиктом знатока, а не кодера" },
    { id: "not-author", doc: "charter", text: "Срез проверяет не та сессия, что его писала" },
    { id: "word-design", doc: "charter", text: "Схема решения меняется только с вашего слова" },
    { id: "inbox-6h", doc: "flow-bug", text: "Тикет лежит в инбоксе не дольше шести часов" },
    { id: "down-only", doc: "rules", text: "Системы зависят только вниз: игра → решения → основа" },
    { id: "fight-no-campaign", doc: "deps-fight", text: "Бой не зависит от кампании" },
    { id: "move-no-fight", doc: "deps-fight", text: "Движение не зависит от боя" },
    { id: "boss-api", doc: "deps-fight", text: "Боссы ходят в бой только через его API" },
    { id: "fight-90", doc: design("Бой"), text: "Эталоны боя держат не меньше 90 %" },
    { id: "one-target", doc: design("Бой: выбор цели"), text: "Цель выбирает один модуль" },
    { id: "pool-1s", doc: design("Бой: уклонение"), text: "Бот не стоит в луже дольше секунды" },
    { id: "out-before-end", doc: design("Бой: уклонение"), text: "Из зоны удара бот выходит до его конца" },
    { id: "flask-55", doc: design("Бой: фляги"), text: "Флягу здоровья бот пьёт ниже 55 % жизни", pic: ["Жизни 40 % — бот ждёт конца умения", "Жизни 54 % — фляга сразу"] },
    { id: "flask-out", doc: design("Бой: фляги"), text: "В зоне удара фляга не пьётся: сначала шаг наружу", pic: ["Фляга в зоне удара: бот пьёт и стоит", "Шаг наружу, затем фляга"] },
    { id: "path-owner", doc: design("Движение"), text: "Путь считает только движение: остальные просят точку" },
    { id: "no-idle", doc: design("Движение: застревание"), text: "Без врагов рядом бот не стоит дольше трёх секунд" },
    { id: "stuck-back", doc: design("Движение: застревание"), text: "Застрявший бот сначала отходит назад и только потом ищет обход", pic: ["Застрял — сразу ищет обход и упирается снова", "Шаг назад, затем обход"] },
    { id: "step-order", doc: design("Кампания: порядок шагов"), text: "Шаг кампании не начинается, пока не сдан прошлый" },
    { id: "one-tick", doc: design("Основа: уровни решений"), text: "Одно решение на кадр игры: чтение, решение, команда" },
    { id: "exec-only", doc: design("Основа: канал команд"), text: "Команды в игру шлёт только исполнитель" },
    { id: "signed", doc: design("Проверка"), text: "Эталон без подписи знатока в приёмку не идёт" },
    { id: "about-goal", doc: "about", text: "Проект — бот, который проходит кампанию игры без человека" },
    { id: "about-ask", doc: "about", text: "Вопрос человеку — только когда без ответа работа стоит" },
    { id: "about-number", doc: "about", text: "Сдавая работу, назови одно число: что было и что стало", pic: ["«Стало лучше», «ускорил», «почти готово»", "«Красных эталонов боя: 9 → 4»"] },
    { id: "about-tools", doc: "about", text: "Все инструменты игрока: разбор, решение и дизайн в бою, движении и прохождении отвечают на вопрос «чем живой игрок решил бы это здесь» по всему набору, а не по одной оси — умения, фляги, уклонение, место, предметы, свитки порталов, выход в город и возврат", pic: ["Разбор по одной оси: только умения", "Весь набор игрока: умения, фляги, уклонение, место, предметы, порталы, город"] },
    { id: "triage-frame", doc: "triage", text: "Причину называет кадр записи, а не догадка: без кадра причина не пишется" },
    { id: "triage-class", doc: "triage", text: "У случая один класс из словаря разбора" },
    { id: "triage-repeat", doc: "triage", text: "Повтор закрытого случая — новый тикет знатоку, а не кодеру", pic: ["Повтор закрытого случая — тикет кодеру", "Повтор закрытого случая — тикет знатоку"] },
    { id: "sign-expert", doc: "sign-etalon", text: "Запись подписывает знаток, а не её автор" },
    { id: "dodge-red", doc: "dodge-check", text: "Срез боя не сдаётся с красным эталоном уклонения" },
  ];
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
      `Правило одно: **бот не стоит в луже дольше секунды** — в дизайне [Бой: уклонение](page/${design("Бой: уклонение")}). Как этого добиться, там не сказано.`,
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
/** Срез после слов человека «повторы должны отсеиваться до триажа»: роль перерисовала страницу. */
export const BOT_REDRAW: Record<string, string> = { "flow-bug": page("flow.html", { site: "bot", page: "flow-bug", flow: "bug2" }) };

/* ===== Switchboard ===== */
export const SB_KINDS: KindDef[] = [
  { name: "charter", title: "Устав", one: "устав", about: "Правила репозитория и путь изменения до прода" },
  { name: "rules", title: "Правила", one: "правила", about: "Как принято в части системы" },
  { name: "design", title: "Дизайны", one: "дизайн", about: "Решение, принятое до кода" },
  { name: "view", title: "Срезы", one: "срез", about: "Взгляд на проект, нарисованный по просьбе человека" },
  { name: "skill", title: "Скилы", one: "скил", about: "Как сессии проекта делают повторяющуюся работу" },
  { name: "feature", title: "Фичи", one: "фича", about: "Что человек может сделать или увидеть" },
  { name: "test", title: "Эталоны", one: "эталон", about: "Свойство части на зафиксированном входе" },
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
const SB_DESIGNS: Array<[string, string, Mark]> = [
  ["Мастерская", "services/workshop", "ok"], ["Доски и тикеты", "services/workshop", "ok"], ["Побудки ролей", "services/workshop", "ok"], ["Панель работы", "services/workshop", "ok"], ["Сайты флота", "services/sites", "ok"],
  ["Экран «Мастерская»", "web/screens", "ok"], ["Низ разговора", "web/screens", "ok"], ["Вложенные сессии сворачиваются", "web/screens", "ok"], ["Ошибки на виду", "web", "ok"], ["Документы", "web", "ask"],
  ["Аккаунты и модели", "host/accounts", "ok"], ["Два запаса недели", "host/accounts", "ok"], ["Свободная смена модели", "host/proxy", "ok"], ["Рычаг аккаунта", "host/accounts", "ok"], ["Файлы сессии", "host/files", "ok"], ["Память флота", "host", "ok"],
  ["Сжатие при простое", "host/chat", "ask"], ["Откат разговора", "host/chat", "ask"], ["Совет одной сессией", "host", "ask"], ["Голос в сессиях", "services", "ask"],
  ["Связь сессий и знание о флоте", "protocol", "ok"], ["ChatGPT в сессиях флота", "host/proxy", "ok"],
  ["Быстрый путь в прод", "tools/deploy", "ok"], ["Флот в коробке", "tools/box", "ok"], ["Проверка всех систем", "tools/box", "ok"], ["Тесты без случайности", "tools/live", "ok"], ["Идентификация", "platform/fleet", "none"],
];
export const SB_PLACES = places(SB_TREE);
export function sbRows(T: number): Entity[] {
  const r = rng(23), out: Entity[] = [];
  SB_DESIGNS.forEach(([t, place, st], i) => { const state: Mark = st === "ask" ? "none" : st; out.push({ id: `design-${i + 1}`, place, kind: "design", title: t, state, at: T - (27 - i) * DAY, page: page("page.html", { site: "sb", page: `design-${i + 1}`, kind: "Дизайн", title: t, state, place }), note: null, made: { from: "docs/designs", by: "show@laptop", commit: "32a02bc" } }); });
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
    { id: "charter", place: "", kind: "charter", title: "Устав репозитория", at: T - 2 * DAY, page: page("flow.html", { site: "sb", page: "charter", flow: "sbcharter" }), made: { from: "CLAUDE.md", by: "arch@laptop", commit: "32a02bc" } },
    ...[["host", "Host"], ["platform", "Платформа"], ["platform/machine", "объект машины"], ["keeper", "Keeper"], ["services", "Службы"], ["tools", "Инструменты"], ["protocol", "Договор"]].map(([place, title]) => rulesRow("sb", place!, title!, T - 12 * DAY)),
  );
  for (const [id, title, tag] of SB_FEATURES) out.push({ id, place: "system", kind: "feature", title, state: "none", ...(tag ? { tags: [tag] } : {}), at: T - 3 * DAY, page: page("page.html", { site: "sb", page: id, title }) });
  out.push({ id: "deliver", place: "", kind: SKILL, title: "Довести до прода", about: "Доводит принятое до конца: код с проверкой, слияние, выкладка CI, второй проход. Бери на «делай» после принятого дизайна.", rev: 3, at: T - 3 * DAY, page: page("skill.html", { site: "sb", page: "deliver" }), made: { from: "устав репозитория", by: "arch@laptop" } });
  out.push({ id: "flow-request", place: "", kind: VIEW, title: "Как запрос идёт от страницы до сессии", at: T - 2 * DAY, page: page("flow.html", { site: "sb", page: "flow-request", flow: "request" }), made: { from: "код", by: "show@laptop", commit: "32a02bc" } });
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
    { page: "session-open", sign: "stuck", ...none, stuck: 7, refused: 4, left: 3, stuckAt: T - 26 * 3_600_000, words: { bad_dir: 1, open_failed: 3 }, people: [by(me, 21, 12)] }, { page: "model-switch", sign: "ok", ...none, stuck: 1, again: 1, stuckAt: T - 5 * DAY, people: [by(me, 51, 13, 4)] },
    { page: "rewind", sign: "stuck", ...none, stuck: 3, refused: 1, slow: 2, stuckAt: T - 3 * DAY, words: { no_checkpoint: 1 }, people: [by(me, 6, 3), by(anya, 1, 1, 1)] }, { page: "work-list", sign: "ok", ...none, people: [by(me, 320, 22, 60), by(anya, 41, 11, 41)] },
    ...["fork", "voice", "spend", "telegram"].map((page): UseRow => ({ page, sign: "none", ...none, people: [] })),
  ];
  return own ? all.map((r) => { const people = r.people.filter((p) => p.person === me); return people.length ? { ...r, people } : { page: r.page, sign: "none", ...none, people }; }) : all;
}
const SB_ABOUT: Record<string, string> = {
  charter: "Правила репозитория и путь изменения от слова человека до прода",
  "flow-request": "Путь запроса от страницы до сессии Claude: части и что идёт между ними",
};
/** Секции документов Switchboard: устав репозитория, правила частей, дизайны. */
export function sbSects(rows: Entity[]): Sect[] {
  const design = (title: string) => rows.find((e) => e.kind === "design" && e.title === title)!.id;
  return [
    { id: "web-via-services", doc: "charter", text: "Страница не ходит в платформу мимо служб" },
    { id: "contract", doc: "charter", text: "Части пользуются друг другом только через контракт" },
    { id: "one-owner", doc: "charter", text: "У каждого понятия один владелец" },
    { id: "ci-only", doc: "charter", text: "На флот выкладывает только CI" },
    { id: "prod-word", doc: "charter", text: "Прод — только по слову человека" },
    { id: "no-compat", doc: "charter", text: "Обратной совместимости и кодовых миграций нет" },
    { id: "single-point", doc: rulesId("host"), text: "Host — единственная точка к сессиям" },
    { id: "limits", doc: rulesId("host"), text: "У каждой операции есть лимит и штатная остановка" },
    { id: "no-modules", doc: rulesId("platform"), text: "Платформа не знает модулей" },
    { id: "no-disk", doc: rulesId("platform/machine"), text: "Объект машины не пишет на диск" },
    { id: "keeper", doc: rulesId("keeper"), text: "Keeper ничего не решает" },
    { id: "stateless", doc: rulesId("services"), text: "Worker служб — без состояния" },
    { id: "signal", doc: rulesId("tools"), text: "Тест ждёт сигнал системы, а не время" },
    { id: "docs-two", doc: design("Документы"), text: "У документа два вида: страница и суть текстом" },
    { id: "idle-compact", doc: design("Сжатие при простое"), text: "Простаивающую сессию Host сжимает сам на 54-й минуте" },
    { id: "idle-quiet", doc: design("Сжатие при простое"), text: "Ход без ответа не зовёт человека" },
    { id: "rewind-same", doc: design("Откат разговора"), text: "Откат разговора идёт в том же окне" },
    { id: "council-one", doc: design("Совет одной сессией"), text: "Совет трёх моделей — одна сессия с несколькими ведомыми" },
    { id: "voice-worker", doc: design("Голос в сессиях"), text: "Голос распознаёт служба, сессия получает текст" },
  ];
}
/** Свободная часть главных документов Switchboard — в их версии для агента. */
export const SB_FREE: Record<string, string[]> = {
  deliver: ["## Шаги\n1. Код со своей проверкой.\n2. PR и проверка в CI.\n3. Слияние — выкладка на тестовый флот.\n4. Второй проход: дизайн против результата."],
  charter: ["Пояснения агент уточняет сам, пока суть не меняется.", "Раскладку папок и имена модулей решает архитектор."],
  "flow-request": ["Показывает путь запроса от страницы до сессии Claude: части и что идёт между ними.", "Собрано из договора и манифестов частей, ревизия 32a02bc."],
};
