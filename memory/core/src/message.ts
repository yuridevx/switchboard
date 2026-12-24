// Текст сообщения памяти: память целиком (начало разговора, после сжатия) и «память изменилась» (новый шаг).
// Слова — вариант 4 евала дизайна «память проекта — папка в git»: каждая строка «как пользоваться» закрывает промах, найденный на сессиях.
// Кто читает, пишет ли, его теги и путь папки приходят параметрами: сессий, моделей и флота ядро не знает.
import { aimsOf } from "./direction.ts";
import { FLEET, isDirection } from "./layout.ts";
import { type Aim, type Head, parse, wordsOf } from "./record.ts";

/** Файл памяти: путь от папки памяти и текст. */
export type Entry = { path: string; text: string };

/** Вид записи «поправка человека»: в индексе такие идут первой группой. */
const FEEDBACK = "feedback";

const WHERE = (dir: string) => `Память проекта — папка ${dir}: записи, скилы и сайты проекта файлами. Она общая для всех сессий проекта и живёт в git. Память целиком могла прийти в этот разговор не раз: действует последняя и изменения после неё.`;
const READS = "Ты её читаешь обычными инструментами файлов. Записывать в неё на твоей модели нельзя: запись не будет принята; файлы своей рабочей папки пиши как обычно.";
const WRITES = "Ты её читаешь и пишешь обычными инструментами файлов; коммит делает машина. Сохраняй то, что пригодится в следующих разговорах: поправку или постоянное предпочтение человека (вид feedback — правило, зачем оно и где действует), проверенный факт проекта, решение с причиной. Запись — файл .md с шапкой: name, description (одна строка: по ней запись находят в индексе), type, tags. Одна тема — один файл: сначала поищи запись, которую стоит дополнить. Ход текущей задачи не сохраняй.";
/** Правило пишущей модели о цвете рисунка: страница записи даёт цвета для светлой и тёмной темы. */
const COLORS = "- Цвет в рисунке называй именем цвета страницы, а не числом: fill=\"var(--go)\" — хорошо и «должно», var(--bad) — плохо и «сейчас», var(--blue) — акцент; ещё есть var(--fg), var(--muted), var(--line), var(--soft). Цвет числом не меняется с тёмной темой и на ней теряется.";
const HOW = [
  "- Ниже индекс: строка на запись — путь, имя и о чём она. Перед ответом и перед любой работой пройди индекс глазами и открой записи, которые подходят к делу, даже когда о них не спросили: адрес, порт, ключ, принятый порядок бери из записи, а не из общего знания. Остальные записи не открывай. «В памяти этого нет» говори после того, как проверила индекс. Записанное отделяй от своего вывода: чего в записях прямо не сказано, фактом не пиши — скажи, что в памяти этого нет, или назови это выводом.",
  "- В записи может стоять рисунок (блок svg): подпись узла — текст внутри него, пояснение узла — data-tip. Пояснения читай как текст записи.",
  "- Запись в ответе и в тексте другой записи называй адресом её страницы: page/имя файла без «.md» (code/ports.md — page/ports). Человеку адрес показан ссылкой на страницу записи, путь файла — нет.",
  "- Скил — готовый порядок одной работы. Задача подходит под описание скила или человек написал «/имя» — сначала прочти файл скила целиком и делай по нему. Помощнику (субагенту) это сообщение не приходит: скил для его работы назови ему путём к файлу. После сжатия разговора скил, по которому работаешь, прочти заново.",
];
/** Что такое направление — строкой, когда оно у читателя есть: ориентир, который читают, а не правило, за которым следят. Когда его правят,
 *  говорят только пишущей модели. */
const DIRECTION = (writes: boolean) => `- «Направление» ниже — куда человек ведёт проект и что ему важно. Это ориентир, а не приказ: выбирая путь, бери тот, что ближе к нему; дело требует другого — делай, как лучше делу, и скажи человеку одной строкой, где отошла и почему. Новое слово человека сильнее направления.${writes ? " Запись меняешь, когда человек назвал её сам — направление, видение, гайдлайн: сразу и коротко; другое его «запомни» — поправка или обычная запись." : ""} Расхождений с ней не ищи и правок не предлагай: разбирать их ему некогда.`;
/** Что такое «→ куда идём» в строке индекса — строкой, когда схемы у читателя есть. Слова прошли пробу на трёх моделях (page/d-aim, «Проба»). */
const AIMS = "- «→ куда идём» в строке индекса — схема, на которую человек сказал «ок»: место проекта и ход одной фразой, нарисована она в этой записи. Работаешь над этим местом — веди код к его схеме; своей строки нет — ведёт ближайшая сверху. Схема — общий ход, а не задание: подробности решаешь сама, разница в них — не нарушение. Код разошёлся со схемой по недосмотру — поправь или заведи тикет, человеку об этом не пиши. Дело требует другого хода — делай, как лучше делу, и нарисуй новую схему в дизайне: человек увидит её там, вопроса ему не задавай.";
/** Правило читающей модели: сама она в память не пишет, новое отдаёт строкой. */
const FOR_MEMORY = "- Человек сказал в разговоре новое, что пригодится и в следующих разговорах, — поправку, постоянное предпочтение («на будущее», «у нас принято», «всегда»), проверенный факт, решение с причиной — закончи ответ строкой «Для памяти: …». Это единственный путь новому попасть в память: строку запишет сильная модель, без неё сказанное пропадёт вместе с разговором. Строка нужна и в коротком ответе. То, что ты узнала из самой памяти, в неё не клади: оно уже записано.";
const FEEDBACK_FIRST = "Поправки человека — действуют на каждый ответ ему, открывать их для этого не нужно:";
const CHANGED = "Память проекта изменилась:";
const OPEN = `<fleet kind="memory">`, CLOSE = "</fleet>";
const END = "Конец памяти. Дальше — сообщение, на которое нужно ответить.";

type Listed = { path: string; text: string; head: Head; /** её схема ведёт место проекта */ leads?: Aim & { place: string } };

/** Записи с шапкой, которые идут читателю с этими тегами, по порядку путей. Теги не названы — все; запись без тегов идёт каждому, и запись, чья
 *  схема ведёт место, — тоже: код места правят и те, кому тег дизайна не назван. Направления здесь нет: оно приходит целиком. */
function listed(records: Entry[], tags: string[] | undefined): Listed[] {
  // общая папка флота мест проекта не ведёт
  const leads = new Map(aimsOf(records.filter((r) => !r.path.startsWith(`${FLEET}/`))).map((a) => [a.path, a]));
  return records
    .filter((r) => !isDirection(r.path))
    .flatMap((r): Listed[] => { const { head } = parse(r.text); return head ? [{ ...r, head, leads: leads.get(r.path) }] : []; })
    .filter((r) => !tags || r.leads || !r.head.tags.length || r.head.tags.some((t) => tags.includes(t)))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Сколько знаков описания записи идёт в строку индекса: мера «описание» проверки записи — то же число. */
export const ABOUT_MAX = 200;
/** Строка записи в индексе: путь, имя и описание из шапки; описание длиннее меры обрезано — целиком оно в файле. Схема записи ведёт место — ещё и куда. */
const line = (r: Listed) => `- ${r.path} — ${r.head.name}: ${r.head.description.length > ABOUT_MAX ? `${r.head.description.slice(0, ABOUT_MAX)}…` : r.head.description}${r.leads ? ` → куда идём at/${r.leads.place}${r.leads.page ? ` page/${r.leads.page}` : ""}: ${r.leads.say}` : ""}`;
/** Направления папок читателя — общей и своей: идут целиком и мимо тегов, в индексе не повторяются. */
const directionsOf = (records: Entry[]): Entry[] => records.filter((r) => isDirection(r.path)).map((r) => ({ path: r.path, text: wordsOf(r.text).replace(/^#{1,2} /gm, "### ") }));

/** Индекс: строка на запись из её шапки. Поправки человека — первой группой: они действуют на каждый ответ. */
export function index(records: Entry[], tags?: string[]): string[] {
  return indexOf(listed(records, tags));
}
function indexOf(all: Listed[]): string[] {
  const first = all.filter((r) => r.head.type === FEEDBACK);
  if (!first.length) return all.map(line);
  return [FEEDBACK_FIRST, ...first.map(line), "Остальные записи:", ...all.filter((r) => r.head.type !== FEEDBACK).map(line)];
}

/** Разделы сообщения «память целиком», которые меняются от сборки к сборке. Целое, данное читателю по другому перечню, устарело: ему нужно новое. */
export const PARTS = ["instructions", "direction", "index", "skills"] as const;

export type Memory = {
  /** Название проекта — в заголовок сообщения. */
  project: string;
  /** Путь папки памяти у читателя: по нему он открывает записи. */
  dir: string;
  /** Читатель вправе писать память; нет — новое он отдаёт строкой «Для памяти». */
  writes: boolean;
  /** Файлы записей. */
  records: Entry[];
  /** Файлы инструкций: общей папки и проекта, в этом порядке — идут дословно; не названы — раздела нет. */
  instructions?: Entry[];
  /** Теги читателя: по ним отбирается индекс; не названы — вся память. */
  tags?: string[];
  /** Файлы скилов (SKILL.md); не названы — раздела нет. */
  skills?: Entry[];
};

/** Сообщение «память целиком»: как пользоваться, инструкции, направление, индекс из шапок, список скилов. */
export function memoryMessage(m: Memory): string {
  const directions = directionsOf(m.records), all = listed(m.records, m.tags);
  return [
    OPEN,
    `# Память проекта «${m.project}»`,
    WHERE(m.dir),
    m.writes ? WRITES : READS,
    "",
    "## Как пользоваться",
    ...HOW,
    ...(directions.length ? [DIRECTION(m.writes)] : []),
    ...(all.some((r) => r.leads) ? [AIMS] : []),
    m.writes ? COLORS : FOR_MEMORY,
    ...(m.instructions ? ["", "## Инструкции", ...m.instructions.map((f) => `### ${f.path}\n${f.text.trim()}`)] : []),
    ...directions.flatMap((d) => ["", `## Направление (запись ${d.path})`, d.text]),
    "",
    "## Индекс",
    ...indexOf(all),
    ...(m.skills ? ["", "## Скилы", ...skillsOf(m.skills).map((k) => `- ${skillLine(k)}`)] : []),
    CLOSE,
    END,
  ].join("\n");
}

/** Скил: имя и когда его брать — из шапки его SKILL.md. */
export type Skill = Entry & { name: string; about: string };
/** Скилы по порядку путей: файл без шапки — не скил. */
export const skillsOf = (files: Entry[]): Skill[] => files.flatMap((f) => { const h = parse(f.text).head; return h ? [{ ...f, name: h.name, about: h.description }] : []; }).sort((a, b) => (a.path < b.path ? -1 : 1));
const skillLine = (k: Skill) => `${k.name} — ${k.about} (файл ${k.path})`;

/** Тексты, которые у читателя лежат целиком, стали другими: новый текст — целиком, убранный — строкой. Перемена одних пробелов и рисунка
 *  с теми же словами изменением не считается. */
function texts(was: Entry[], now: Entry[], say: { came: string; changed: string; gone: string; at: string }): string[] {
  const had = new Map(was.map((e) => [e.path, e.text])), flat = (s?: string) => s?.replace(/\s+/g, " ").trim();
  return [
    ...now.filter((e) => flat(had.get(e.path)) !== flat(e.text)).map((e) => `- ${had.has(e.path) ? say.changed : say.came} (${say.at} ${e.path}):\n${e.text.trim()}`),
    ...was.filter((e) => !now.some((n) => n.path === e.path)).map((e) => `- ${say.gone} (${say.at} ${e.path})`),
  ];
}

/** Сообщение «память изменилась»: что стало другим между двумя состояниями папки для читателя с этими тегами — инструкции и направление
 *  с другими словами, новые и снятые; новые записи, записи с другой строкой индекса и убранные. Всё это у читателя — копия: что делает её
 *  устаревшей, приходит строкой. Правка текста записи при прежней строке индекса копию не меняет — о ней сообщения нет.
 *  writes — вправе ли читатель писать память; turned — право это только что сменилось: оно называется. instructions и skills — их файлы «было»
 *  и «стало»: новый, изменённый и убранный скил идут строкой. replaced — строки самого читателя, которые заменили другие: он писал их сам и
 *  живёт с прежним текстом, поэтому о них сказано и при прежней строке индекса, и мимо тегов; at — коммит, где его текст цел. "" — сообщать нечего. */
export function memoryChanged(c: { was: Entry[]; now: Entry[]; tags?: string[]; writes: boolean; turned?: boolean; instructions?: { was: Entry[]; now: Entry[] }; skills?: { was: Entry[]; now: Entry[] }; replaced?: { at: string; files: { path: string; was: string[]; now: string[]; by: string[] }[] } }): string {
  const now = listed(c.now, c.tags), mine = listed(c.was, c.tags);
  const had = new Map(listed(c.was, undefined).map((r) => [r.path, line(r)])), has = new Set(now.map((r) => r.path));
  const lines: string[] = c.turned ? [`- ${c.writes ? WRITES : READS}`] : [];
  const led = directionsOf(c.was), leads = directionsOf(c.now);
  lines.push(...texts(c.instructions?.was ?? [], c.instructions?.now ?? [], { came: "Инструкции появились", changed: "Инструкции изменены", gone: "Инструкции сняты", at: "файл" }));
  // первое направление читателю объясняют: в его памяти строки о нём нет
  if (!led.length && leads.length) lines.push(DIRECTION(c.writes));
  lines.push(...texts(led, leads, { came: "Направление появилось", changed: "Направление изменено", gone: "Направление снято", at: "запись" }));
  // и первую схему — тоже
  if (!mine.some((r) => r.leads) && now.some((r) => r.leads)) lines.push(AIMS);
  for (const r of now) {
    if (!had.has(r.path)) lines.push(`- Новая запись: ${line(r).slice(2)}`);
    else if (had.get(r.path) !== line(r)) lines.push(`- Строка записи в индексе изменена: ${line(r).slice(2)}`);
  }
  for (const r of mine) if (!has.has(r.path)) lines.push(`- Запись убрана: ${r.path}`);
  const before = new Map((c.skills?.was ?? []).map((k) => [k.path, k.text]));
  for (const k of skillsOf(c.skills?.now ?? [])) {
    if (!before.has(k.path)) lines.push(`- Новый скил: ${skillLine(k)}`);
    else if (before.get(k.path) !== k.text) lines.push(`- Скил изменён: ${skillLine(k)}`);
  }
  const stays = new Set((c.skills?.now ?? []).map((k) => k.path));
  for (const k of skillsOf(c.skills?.was ?? [])) if (!stays.has(k.path)) lines.push(`- Скил убран: ${k.name} (файл ${k.path})`);
  const short = (l: string[]) => { const t = l.map((x) => x.trim()).join(" / "); return `«${t.length > ABOUT_MAX ? `${t.slice(0, ABOUT_MAX)}…` : t}»`; };
  for (const f of c.replaced?.files ?? []) lines.push(`- Твои строки ${f.now.length ? "заменены" : "убраны"} (файл ${f.path}, ${f.by.join(", ")}): было ${short(f.was)}${f.now.length ? `, стало ${short(f.now)}` : ""}. Прежний текст целиком: git show ${c.replaced!.at.slice(0, 8)}:${f.path}`);
  return lines.length ? [OPEN, CHANGED, ...lines, CLOSE, END].join("\n") : "";
}
