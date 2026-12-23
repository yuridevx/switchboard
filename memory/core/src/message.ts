// Текст сообщения памяти: память целиком (начало разговора, после сжатия) и «память изменилась» (новый шаг).
// Слова — вариант 4 евала дизайна «память проекта — папка в git»: каждая строка «как пользоваться» закрывает промах, найденный на сессиях.
// Кто читает, пишет ли, его теги и путь папки приходят параметрами: сессий, моделей и флота ядро не знает.
import { pieces, plain } from "./figure.ts";
import { fixed, keyOf, parse, sectionText, words, type Head, type Section } from "./record.ts";

/** Файл памяти: путь от папки памяти и текст. */
export type Entry = { path: string; text: string };

/** Вид записи «поправка человека»: в индексе такие идут первой группой. */
const FEEDBACK = "feedback";
/** Вид записи «дизайн»: как устроена одна часть системы. Нужен тому, кто этой части касается. */
const DESIGN = "design";

const WHERE = (dir: string) => `Память проекта — папка ${dir}: записи, скилы и сайты проекта файлами. Она общая для всех сессий проекта и живёт в git.`;
const READS = "Ты её читаешь обычными инструментами файлов. Записывать в неё на твоей модели нельзя: запись не будет принята; файлы своей рабочей папки пиши как обычно.";
const WRITES = "Ты её читаешь и пишешь обычными инструментами файлов; коммит делает машина. Сохраняй то, что пригодится в следующих разговорах: поправку или постоянное предпочтение человека (вид feedback — правило, зачем оно и где действует), проверенный факт проекта, решение с причиной. Запись — файл .md с шапкой: name, description (одна строка: по ней запись находят в индексе), type, tags. Одна тема — один файл: сначала поищи запись, которую стоит дополнить. Ход текущей задачи не сохраняй.";
/** Правило пишущей модели о цвете рисунка: страница записи даёт цвета для светлой и тёмной темы. */
const COLORS = "- Цвет в рисунке называй именем цвета страницы, а не числом: fill=\"var(--go)\" — хорошо и «должно», var(--bad) — плохо и «сейчас», var(--blue) — акцент; ещё есть var(--fg), var(--muted), var(--line), var(--soft). Цвет числом не меняется с тёмной темой и на ней теряется.";
const HOW = [
  "- Ниже индекс: строка на запись — путь, имя и о чём она. Перед ответом и перед любой работой пройди индекс глазами и открой записи, которые подходят к делу, даже когда о них не спросили: адрес, порт, ключ, принятый порядок бери из записи, а не из общего знания. Остальные записи не открывай. «В памяти этого нет» говори после того, как проверила индекс. Записанное отделяй от своего вывода: чего в записях прямо не сказано, фактом не пиши — скажи, что в памяти этого нет, или назови это выводом.",
  "- В записи может стоять рисунок (блок svg): подпись узла — текст внутри него, пояснение узла — data-tip. Пояснения читай как текст записи.",
  "- Секция со знаком 🔒 закреплена словом человека и действует дословно: её текст меняет только он. Закреплённое по твоим тегам стоит ниже: правила — своим текстом, дизайны — заголовками. Условия, числа и исключения стоят на рисунке секции в записи: касается она твоей работы — сначала открой её там по заголовку.",
  "- Запись в ответе и в тексте другой записи называй адресом её страницы: page/имя файла без «.md» (code/ports.md — page/ports). Человеку адрес показан ссылкой на страницу записи, путь файла — нет.",
  "- Скил — готовый порядок одной работы. Задача подходит под описание скила или человек написал «/имя» — сначала прочти файл скила целиком и делай по нему. Помощнику (субагенту) это сообщение не приходит: скил для его работы назови ему путём к файлу. После сжатия разговора скил, по которому работаешь, прочти заново.",
];
/** Правило пишущей модели о расхождении: строку «нарушена» пишет любая сессия без слова человека — её видит каждый, кому секция приходит. */
const BROKEN = "- Видишь в работе, что закреплённая секция расходится с кодом или свежей записью, — впиши сразу под её заголовком строку «нарушена: что и где расходится»: слова человека для этого не нужно, текст секции не трогай. Её увидит каждый, кому приходит секция или её заголовок; расхождение устранено — убери её.";
/** Правило читающей модели: сама она в память не пишет, новое отдаёт строкой. */
const FOR_MEMORY = "- Человек сказал в разговоре новое, что пригодится и в следующих разговорах, — поправку, постоянное предпочтение («на будущее», «у нас принято», «всегда»), проверенный факт, решение с причиной — закончи ответ строкой «Для памяти: …». Это единственный путь новому попасть в память: строку запишет сильная модель, без неё сказанное пропадёт вместе с разговором. Строка нужна и в коротком ответе. То, что ты узнала из самой памяти, в неё не клади: оно уже записано.";
const DESIGNS = "### Закреплено в дизайнах — только заголовки\nДизайн говорит, как устроена и должна работать одна часть системы. Касаешься этой части — правишь её код, отвечаешь о ней, меняешь её настройку — сначала открой в записи секцию по её заголовку: она действует дословно, условия и числа стоят там.";
const FEEDBACK_FIRST = "Поправки человека — действуют на каждый ответ ему, открывать их для этого не нужно:";
const CHANGED = "Память проекта изменилась:";
const OPEN = `<fleet kind="memory">`, CLOSE = "</fleet>";
const END = "Конец памяти. Дальше — сообщение, на которое нужно ответить.";

type Listed = { path: string; text: string; head: Head };

/** Записи с шапкой, которые идут читателю с этими тегами, по порядку путей. Теги не названы — все; запись без тегов идёт каждому. */
function listed(records: Entry[], tags: string[] | undefined): Listed[] {
  return records
    .map((r) => ({ ...r, head: parse(r.text).head }))
    .filter((r): r is Listed => !!r.head && (!tags || !r.head.tags.length || r.head.tags.some((t) => tags.includes(t))))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Сколько знаков описания записи идёт в строку индекса: мера «описание» проверки записи — то же число. */
export const ABOUT_MAX = 200;
/** Строка записи в индексе: путь, имя и описание из шапки; описание длиннее меры обрезано — целиком оно в файле. */
export const line = (r: Pick<Listed, "path" | "head">) => `- ${r.path} — ${r.head.name}: ${r.head.description.length > ABOUT_MAX ? `${r.head.description.slice(0, ABOUT_MAX)}…` : r.head.description}`;
/** Закреплённая секция и запись, в которой она стоит. */
type Pin = { path: string; design: boolean; s: Section };
const fixedOf = (records: Listed[]): Pin[] => records.flatMap((r) => fixed(r.text).map((s) => ({ path: r.path, design: r.head.type === DESIGN, s })));
/** Короче — у секции нет своих слов: всё сказано рисунком. */
const GIST_MIN = 60;
/** Закреплённое читателю: память едет в каждом шаге сессии, поэтому секция дизайна приходит одним заголовком, остальные — своим текстом без рисунка;
 *  своего текста у секции нет — с рисунком. */
function gist({ design, s }: Pin): string {
  if (design) return "";
  const own = plain(pieces(s.body).filter((p) => typeof p === "string").join(""));
  return own.replace(/^(Действует|Чем держится|Замена).*$/gm, "").trim().length < GIST_MIN ? sectionText(s) : own;
}
/** Расхождение видит каждый, кому секция или её заголовок приходит: у дизайна — заметкой в заголовке, у остальных — строками под ним. */
const titleOf = ({ design, s }: Pin) => `${s.title}${design && s.broken.length ? ` (нарушена: ${s.broken.join("; ")})` : ""}`;
const under = (p: Pin, broken: string[], text = "") => [...(p.design ? [] : broken), text].map((x) => `\n${x}`).join("").trimEnd();
const notesOf = (p: Pin) => p.s.broken.map((b) => `нарушена: ${b}`);
/** Закреплённое в памяти целиком стоит под заголовком третьего уровня: заголовки внутри его текста уходят глубже — иначе
 *  «## …» записи, закреплённой целиком, читается разделом сообщения рядом с «## Индекс». */
const fixedText = (p: Pin) => `### ${p.s.title} (запись ${p.path})${under(p, notesOf(p), gist(p)).replace(/^#{1,3} /gm, "#### ")}`;
/** Новое или изменённое закреплённое; before — каким оно было. Читателю идёт то же, что в памяти целиком; там этой перемены не видно — сказано,
 *  где она: у дизайна — всегда, у правила — когда другим стал только рисунок. */
function news(p: Pin, before?: Pin): string {
  const text = gist(p), there = !text || (!!before && gist(before) === text);
  return `(запись ${p.path}${there ? ", текст — в ней" : ""}): ${titleOf(p)}${under(p, notesOf(p), there ? "" : text)}`;
}

/** Индекс: строка на запись из её шапки. Поправки человека — первой группой: они действуют на каждый ответ. */
export function index(records: Entry[], tags?: string[]): string[] {
  const all = listed(records, tags);
  const first = all.filter((r) => r.head.type === FEEDBACK);
  if (!first.length) return all.map(line);
  return [FEEDBACK_FIRST, ...first.map(line), "Остальные записи:", ...all.filter((r) => r.head.type !== FEEDBACK).map(line)];
}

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
  /** Теги читателя: по ним отбираются закреплённое и индекс; не названы — вся память. */
  tags?: string[];
  /** Файлы скилов (SKILL.md); не названы — раздела нет. */
  skills?: Entry[];
};

/** Сообщение «память целиком»: как пользоваться, инструкции, закреплённое по тегам, индекс из шапок, список скилов. */
export function memoryMessage(m: Memory): string {
  const records = listed(m.records, m.tags), pins = fixedOf(records);
  const designs = records.flatMap((r) => { const own = pins.filter((p) => p.design && p.path === r.path).map(titleOf); return own.length ? [`- ${r.path}: ${own.join(" · ")}`] : []; });
  return [
    OPEN,
    `# Память проекта «${m.project}»`,
    WHERE(m.dir),
    m.writes ? WRITES : READS,
    "",
    "## Как пользоваться",
    ...HOW,
    ...(m.writes ? [BROKEN, COLORS] : [FOR_MEMORY]),
    ...(m.instructions ? ["", "## Инструкции", ...m.instructions.map((f) => `### ${f.path}\n${f.text.trim()}`)] : []),
    "",
    "## Закреплено",
    ...pins.filter((p) => !p.design).map(fixedText),
    ...(designs.length ? [DESIGNS, ...designs] : []),
    "",
    "## Индекс",
    ...index(m.records, m.tags),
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

/** Сообщение «память изменилась»: что стало другим между двумя состояниями папки для читателя с этими тегами — новое закреплённое,
 *  закреплённое с другими словами, названное нарушенным или снова держащееся, снятое; новые записи, записи с другой строкой индекса
 *  и убранные. Закреплённое и индекс у читателя — копия: всё, что делает её устаревшей, приходит строкой. Правка текста записи при
 *  прежней строке индекса копию не меняет — о ней сообщения нет. Перерисованный рисунок с теми же словами изменением не считается.
 *  writes — у читателя сменилось право писать память: какое оно теперь. skills — файлы скилов «было» и «стало»:
 *  новый, изменённый и убранный скил идут строкой. replaced — строки самого читателя, которые заменили другие: он писал их сам и живёт с
 *  прежним текстом, поэтому о них сказано и при прежней строке индекса, и мимо тегов; at — коммит, где его текст цел. "" — сообщать нечего. */
export function memoryChanged(c: { was: Entry[]; now: Entry[]; tags?: string[]; writes?: boolean; skills?: { was: Entry[]; now: Entry[] }; replaced?: { at: string; files: { path: string; was: string[]; now: string[]; by: string[] }[] } }): string {
  const key = (p: Pin) => `${p.path}#${keyOf(p.s)}`;
  const now = listed(c.now, c.tags), mine = listed(c.was, c.tags);
  const old = new Map(fixedOf(listed(c.was, undefined)).map((p) => [key(p), p]));
  const had = new Map(listed(c.was, undefined).map((r) => [r.path, line(r)])), has = new Set(now.map((r) => r.path));
  const holds = new Set(fixedOf(now).map(key));
  const lines: string[] = c.writes === undefined ? [] : [`- ${c.writes ? WRITES : READS}`];
  for (const p of fixedOf(now)) {
    const before = old.get(key(p));
    const fresh = p.s.broken.filter((b) => !before?.s.broken.includes(b));
    if (before === undefined) lines.push(`- Теперь действует ${news(p)}`);
    else if (words(before.s) !== words(p.s)) lines.push(`- Закреплённое изменено ${news(p, before)}`);
    else if (fresh.length) lines.push(`- Закреплённое названо нарушенным (запись ${p.path}): ${titleOf(p)}${under(p, fresh)}`);
    // расхождение снято: кто получил «нарушена», узнаёт об этом сейчас, а не с памятью целиком
    else if (before.s.broken.length && !p.s.broken.length) lines.push(`- Закреплённое снова держится (запись ${p.path}): ${p.s.title}`);
  }
  for (const p of fixedOf(mine)) if (!holds.has(key(p))) lines.push(`- Закреплённое снято (запись ${p.path}): ${p.s.title}`);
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
