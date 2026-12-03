// Файл страницы документа глазами службы: что в нём читается без модели. Разбор — средствами площадки (HTMLRewriter), своего
// разборщика HTML нет. Из одного прохода выходит всё: шапка, части со словами, блоки текста по порядку, рабочий текст агента,
// ссылки и то, по чему служба называет замечания.
import { HEAD, type Held, LINE_MAX, type Note } from "@sb/protocol";

/** Часть на странице — секция: блок (data-block) с именем (data-part). Её слова — строки содержимого по порядку: заголовки,
 *  подписи рисунка, абзацы; block — элемент части и есть секция. Часть на элементе без data-block — показ части другого документа
 *  или часть прежнего устройства: её слова — пояснение элемента (data-tip), а без пояснения — его текст одной строкой. */
export type PagePart = { id: string; words: string; block: boolean; held?: Held; instead?: string; /** размер рисунка секции (viewBox): ширина самого широкого и высота самого высокого; нет — рисунка в секции нет */ wide?: number; tall?: number;
  /** пара «рисунок ↔ текст» секции: loose — подписи рисунка вне узла с пояснением (агент получает их строкой без связи);
   *  echo — узлы, чьё пояснение лишь повторяет их подписи */
  loose?: string[]; echo?: Array<{ tip: string; caps: string }>;
  /** знаков текста секции на рисунке (подписи) и вне его (заголовок и абзацы; пояснения узлов сюда не входят) */
  pic?: number; out?: number };
/** Имя части для людей — заголовок её секции: первая строка-заголовок, а без неё — первая строка. */
/** Строки секции без её заголовка: заголовок называют отдельно. */
export const restOf = (words: string) => { const lines = words.split("\n"), at = Math.max(0, lines.findIndex((l) => /^#+ /.test(l))); return lines.filter((_, n) => n !== at); };
export const titleOf = (words: string) => { const lines = words.split("\n"), head = lines.find((l) => /^#+ /.test(l)) ?? lines[0] ?? ""; return head.replace(/^#+ /, "").trim(); };
export type Page = {
  title: string; meta: Record<string, string>;
  parts: PagePart[];
  /** текст страницы по порядку: строки блоков; строка MARK + имя — место части */
  body: string;
  /** рабочий текст агента: блоки <script type="text/markdown"> */
  work: string;
  ids: string[]; to: string[]; href: string[];
  /** ширины рисунков (viewBox) и чужие скрипты и стили — для замечаний */
  widths: number[]; outside: string[];
};

/** Строка места части в тексте страницы. */
export const MARK = "\u0001";
const BLOCK = new Set(["p", "li", "td", "th", "h1", "h2", "h3", "h4", "text", "figcaption", "summary", "dt", "dd", "pre", "blockquote", "div", "section", "g", "button", "tr"]);
const SKIP = new Set(["style", "script", "desc"]);
const HELD = new Set(["code", "process", "etalon", "number"]);
const ENTITY: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: " " };
/** Знаки, записанные в HTML сущностями (&lt;, &#8212;), — самими знаками: разбор страницы отдаёт текст и атрибуты как в файле. */
const plain = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, n: string) =>
  n[0] === "#" ? String.fromCodePoint(n[1] === "x" || n[1] === "X" ? parseInt(n.slice(2), 16) : Number(n.slice(1))) : ENTITY[n.toLowerCase()] ?? all);
/** Текст страницы одной строкой: сущности — знаками, пробелы и переносы — одним пробелом. */
const flat = (s: string) => plain(s).replace(/\s+/g, " ").trim();
/** Слова строки для сверки подписи с пояснением: буквы и цифры, длиннее двух знаков, без регистра. */
const wordsOf = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []);
/** Сколько новых слов пояснение должно добавить к подписям узла, чтобы не быть их повтором. */
const ADDS = 3;
/** Слова частей сравниваются без различий в пробелах. */
export const same = (a: string, b: string) => flat(a) === flat(b);

export async function readPage(html: string): Promise<Page> {
  const meta: Record<string, string> = {}, parts: PagePart[] = [], out: string[] = [], ids: string[] = [], to: string[] = [], href: string[] = [], widths: number[] = [], outside: string[] = [];
  let title = "", buf = "", work = "";
  // счётчики вложенности: текст внутри style и script в страницу не идёт; блок рабочего текста собирается отдельно;
  // title вне рисунка — имя документа, внутри рисунка — подпись для читалок, в текст не идёт
  let skip = 0, md = 0, inTitle = 0, svg = 0;
  // части, чей элемент ещё открыт: секция копит свои строки (lines), часть на простом элементе без пояснения — свой текст
  const open: Array<{ part: PagePart; lines?: string[]; /** текст секции на рисунке и вне его — для меры «текст» */ pic?: string; out?: string }> = [];
  // строка страницы: внутри открытой секции-части она — строка её слов, иначе — строка текста страницы
  const emit = (line: string) => { const secs = open.filter((o) => o.lines); if (secs.length) for (const o of secs) o.lines!.push(line); else out.push(line); };
  // узлы рисунка с пояснением, чей элемент ещё открыт: подпись принадлежит ближайшему
  const nodes: Array<{ tip: string; caps: string[] }> = [];
  const flush = (tag?: string) => {
    const t = flat(buf);
    buf = "";
    // подпись рисунка внутри секции-части: у узла с пояснением — его подпись, иначе — подпись без пары
    if (t && tag === "text" && svg > 0) { const node = nodes.at(-1); if (node) node.caps.push(t); else for (const o of open) if (o.lines) (o.part.loose ??= []).push(t); }
    if (t) emit(tag && /^h[1-4]$/.test(tag) ? `${"#".repeat(Number(tag[1]))} ${t}` : tag === "li" ? `- ${t}` : t);
  };
  const rw = new HTMLRewriter().on("*", {
    element(e) {
      const tag = e.tagName.toLowerCase();
      // блок страницы (data-block) — граница строк на любом теге
      const edge = BLOCK.has(tag) || e.getAttribute("data-block") !== null;
      if (edge) flush();
      if (tag === "meta") { const n = e.getAttribute("name"); if (n) meta[n.toLowerCase()] = e.getAttribute("content") ?? ""; }
      const id = e.getAttribute("id"); if (id) ids.push(id);
      const dest = e.getAttribute("data-to"); if (dest) to.push(dest);
      const link = e.getAttribute("href"); if (link && tag === "a") href.push(link);
      if (tag === "svg") {
        const [, , w = 0, h = 0] = (e.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
        if (w) { widths.push(w); for (const o of open) if (o.lines) { o.part.wide = Math.max(o.part.wide ?? 0, w); o.part.tall = Math.max(o.part.tall ?? 0, h); } }
      }
      const src = tag === "script" ? e.getAttribute("src") : tag === "link" && /stylesheet/i.test(e.getAttribute("rel") ?? "") ? e.getAttribute("href") : null;
      if (src && /^(https?:)?\/\//i.test(src)) outside.push(src);
      const isMd = tag === "script" && e.getAttribute("type") === "text/markdown";
      const isSvg = tag === "svg", isTitle = tag === "title" && svg === 0, hidden = SKIP.has(tag) || (tag === "title" && svg > 0);
      if (isSvg) svg++;
      if (isMd) md++; else if (isTitle) inTitle++; else if (hidden) skip++;
      const name = e.getAttribute("data-part"), tip = e.getAttribute("data-tip");
      let mine: (typeof open)[number] | null = null;
      // одно имя части на нескольких элементах (узел и его стрелки) — одна часть: её место и слова даёт первый элемент
      const seen = name ? parts.find((x) => x.id === name) : undefined;
      if (name && !skip && seen) {
        if (!seen.words && tip) seen.words = flat(tip);
      } else if (name && !skip) {
        const held = e.getAttribute("data-held"), instead = e.getAttribute("data-instead"), block = e.getAttribute("data-block") !== null;
        const part: PagePart = { id: name, words: block ? "" : flat(tip ?? ""), block, ...(held && HELD.has(held) ? { held: held as Held } : {}), ...(instead ? { instead } : {}) };
        parts.push(part);
        out.push(MARK + name);
        // секция копит строки всего содержимого; пояснение самой секции — её строка
        if (block) open.push((mine = { part, lines: tip ? [`· ${flat(tip)}`] : [] }));
        else if (!tip) open.push((mine = { part }));
      } else if (tip && !skip) emit(`  · ${flat(tip)}`);
      // узел рисунка: элемент с пояснением внутри рисунка (svg уже посчитан); его подписи соберутся к закрытию
      const node = tip && svg > 0 && !skip && !isSvg ? { tip: flat(tip), caps: [] as string[] } : null;
      if (node) nodes.push(node);
      const close = () => {
        if (edge) flush(tag);
        if (node) {
          nodes.splice(nodes.indexOf(node), 1);
          const caps = node.caps.join(" "), had = wordsOf(caps);
          if (caps && [...wordsOf(node.tip)].filter((w) => !had.has(w)).length < ADDS) for (const o of open) if (o.lines) (o.part.echo ??= []).push({ tip: node.tip, caps });
        }
        if (isSvg) svg--;
        if (isMd) md--; else if (isTitle) inTitle--; else if (hidden) skip--;
        if (mine) {
          if (mine.lines) { mine.part.words = mine.lines.join("\n"); mine.part.pic = flat(mine.pic ?? "").length; mine.part.out = flat(mine.out ?? "").length; }
          open.splice(open.indexOf(mine), 1);
        }
      };
      // у элемента без закрывающего тега (meta, br, img) обработчик конца не ставится: он закрыт сразу
      try { e.onEndTag(close); } catch { close(); }
    },
    text(t) {
      if (md) work += t.text;
      else if (inTitle) title += t.text;
      else if (!skip) {
        // текст простого элемента-части без пояснения — её слова; строкой страницы он второй раз не идёт. Внутри секции-части
        // текст копится строками: их раскладывает flush
        const plainParts = open.filter((o) => !o.lines);
        if (plainParts.length) for (const o of plainParts) o.part.words += t.text;
        else buf += t.text;
        for (const o of open) if (o.lines) { if (svg) o.pic = (o.pic ?? "") + t.text; else o.out = (o.out ?? "") + t.text; }
      }
    },
  });
  await rw.transform(new Response(html)).arrayBuffer();
  flush();
  for (const p of parts) if (!p.block) p.words = flat(p.words);
  return { title: flat(title), meta, parts, body: out.join("\n"), work: work.trim(), ids, to, href, widths, outside };
}

/** Поля шапки, без которых документ некуда поставить. */
export function headOf(p: Page): { title: string; about: string; place: string; kind: string } | null {
  const about = flat(p.meta.description ?? ""), kind = flat(p.meta[HEAD.kind] ?? "");
  if (!p.title || !about || !kind || p.meta[HEAD.place] === undefined) return null;
  return { title: p.title, about, place: flat(p.meta[HEAD.place]!), kind };
}

/** Ширина колонки документа в пульте: рисунок шире — замечание. */
const WIDTH = 760;
/** Поле карточки разбора на телефоне: секцию, которая ждёт слова, человек проверяет там, и проверяет рисунок, а не текст
 *  (слово пользователя 2 дек.). Рисунок под колонку пульта телефон сжимает вдвое: подпись 11,5 px видна как 4,9 px (замер
 *  1 дек.); поле карточки на экране 390 × 844 — 364 × 560 (замер 2 дек.): рисунок 360 × 480 встаёт в него с заголовком. */
const CARD = { w: 360, h: 480 };
/** Мера «текст»: сколько знаков вне рисунка секция, которая ждёт слова, несёт без замечания. Подобрана на 134 секциях трёх
 *  проектов (срез 2 дек.): при 300 мера молчит на пяти секциях с текстом рядом с рисунком, которые человек принял (205–281 знак),
 *  и срабатывает на четырёх ждущих (321–427). */
const TEXT_MAX = 300;
const SIGNS: Array<[sign: string, re: RegExp, text: string]> = [
  ["нажим", /(?:^|[^\p{L}])(ВАЖНО|НИКОГДА|ВСЕГДА|ОБЯЗАТЕЛЬНО|ОБЯЗАН[АЫ]?|НЕЛЬЗЯ|КРИТИЧНО|MUST|NEVER|ALWAYS|CRITICAL|IMPORTANT)(?![\p{L}])|!!/u, "скажи ровно и с причиной"],
  ["подпорка", /думай по шагам|шаг за шагом|step by step|не ленись|будь внимател|будь тщател/i, "сильная модель делает это сама"],
];
/** Служебное в видимом тексте секции — то, по чему человек не пойдёт: путь к файлу, имя инструмента или внутреннее имя через
 *  подчёркивание, номер тикета. Узнаётся по форме, а не по списку: перечень инструментов знает их модуль, а не разбор страницы. */
const SERVICE = /(?:~|\.{1,2})?\/[\w.-]+(?:\/[\w.-]+)+|[\w-]+(?:\/[\w.-]+)+\.[a-z]{1,5}(?![\p{L}\d])|(?<![\p{L}\d_])[a-z]+(?:_[a-z]+)+(?![\p{L}\d_])|(?<![\p{L}\d-])(?=[a-z0-9]*[a-z])(?=[a-z0-9]*\d)[a-z0-9]{4,}-\d+(?![\p{L}\d-])/u;
const cut = (s: string) => (s.length > 90 ? `${s.slice(0, 90)}…` : s);

/** Замечания к версии: механика страницы и признаки текста. Запись они не останавливают. */
export function notesOf(p: Page, o: { must: Array<{ name: string; title: string }>; known: (dest: string) => boolean; otherFixed: Array<{ id: string; doc: string; text: string }>; reasonless: string[]; /** части, которые после этой версии ждут слова человека */ asks: string[]; /** строка документа в индексе проекта */ line: string; /** теги документа, которых нет в словаре устава */ strange: string[] }): Note[] {
  const notes: Note[] = [];
  for (const m of o.must) if (!p.ids.includes(m.name)) notes.push({ sign: "блок", text: `нет блока «${m.title}»: элемент с id="${m.name}"`, block: m.name });
  for (const id of new Set(p.ids.filter((x, i) => p.ids.indexOf(x) !== i))) notes.push({ sign: "имя", text: `id="${id}" стоит у двух элементов` });
  for (const dest of new Set(p.to)) if (/^(page|at)\//.test(dest) && !o.known(dest)) notes.push({ sign: "ссылка", text: `${dest} — такого ${dest.startsWith("page/") ? "документа" : "места"} нет` });
  for (const w of p.widths) if (w > WIDTH) notes.push({ sign: "ширина", text: `рисунок шириной ${w} при колонке ${WIDTH}` });
  for (const src of new Set(p.outside)) notes.push({ sign: "скрипт", text: `страница тянет чужой файл: ${cut(src)}` });
  const lines = p.body.split("\n").filter((l) => !l.startsWith(MARK));
  // признак называется у каждой части, где он есть: человек видит его у предложения, которое закрепляет; в остальном
  // тексте страницы и в рабочем тексте — один раз, по первому месту. Слова частей стоят и в тексте страницы: там их не считаем
  const own = new Set(p.parts.map((x) => flat(x.words)));
  const rest = [...lines, ...p.work.split("\n")].filter((l) => !own.has(flat(l)));
  // цитата в «ёлочках» — чужие слова: разбор, который цитирует нажим, сам нажимом не становится
  const said = (s: string) => s.replace(/«[^»]*»/g, "");
  for (const [sign, re, say] of SIGNS) {
    for (const x of p.parts) if (re.test(said(x.words))) notes.push({ sign, text: `«${cut(x.words.trim())}» — ${say}`, part: x.id });
    const hit = rest.find((l) => re.test(said(l)));
    if (hit) notes.push({ sign, text: `«${cut(hit.trim())}» — ${say}` });
  }
  // три запрета подряд: строки списка или абзацы, которые начинаются с отрицания
  const ban = (l: string) => /^(?:[-*·]\s*)?(?:не|нельзя|никогда|запрещено)(?![\p{L}])/iu.test(l.trim());
  for (const src of [lines, p.work.split("\n").filter((l) => l.trim())]) {
    const at = src.findIndex((_, i) => ban(src[i]!) && ban(src[i + 1] ?? "") && ban(src[i + 2] ?? ""));
    if (at >= 0) { notes.push({ sign: "запреты", text: `три запрета подряд, начиная с «${cut(src[at]!.trim())}» — скажи, что делать` }); break; }
  }
  const seen = new Map<string, number>();
  for (const l of [...lines, ...p.work.split("\n")]) { const k = flat(l).toLowerCase(); if (k.length >= 40) seen.set(k, (seen.get(k) ?? 0) + 1); }
  const twice = [...seen].find(([, n]) => n > 1);
  if (twice) notes.push({ sign: "повтор", text: `фраза стоит дважды: «${cut(twice[0])}» — оставь её в одном месте: читатель ищет разницу между двумя и не находит` });
  for (const x of p.parts) {
    const dup = o.otherFixed.find((f) => f.id !== x.id && same(f.text, x.words));
    if (dup) notes.push({ sign: "копия", text: `те же слова уже закреплены в документе ${dup.doc} (часть ${dup.id}): покажи ту часть, а не повторяй`, part: x.id });
  }
  // секцию, которая ждёт слова, человек читает глазами: длинная строка в ней ему не читается
  for (const x of p.parts) {
    const long = o.asks.includes(x.id) ? x.words.split("\n").find((l) => l.length > LINE_MAX) : undefined;
    if (long) notes.push({ sign: "длинно", text: `«${cut(long)}» — строка в ${long.length} знаков при мере ${LINE_MAX}: секцию, которая ждёт слова, человек читает глазами — заголовок, рисунок, короткие строки; подробности — в рабочую секцию`, part: x.id });
  }
  // служебное — отдельно (дизайн «Карточка на слово человека»): в секции, которая ждёт слова, человек читает видимые строки;
  // пояснения узлов (строки «· …») он открывает сам, и агенту они идут текстом — служебному место там или в рабочем тексте
  for (const x of p.parts) {
    if (!o.asks.includes(x.id) || !x.block) continue;
    for (const l of x.words.split("\n")) {
      const hit = l.trim().startsWith("· ") ? null : SERVICE.exec(l);
      if (hit) { notes.push({ sign: "служебное", text: `«${hit[0]}» в строке «${cut(l.trim())}» — путь, имя инструмента или номер тикета в секции, которая ждёт слова: человек по ним не пойдёт. Перенеси в пояснение узла (data-tip) или в рабочий текст, в строке оставь человеческое название`, part: x.id }); break; }
    }
  }
  for (const x of p.parts) {
    if (!o.asks.includes(x.id) || !x.block) continue;
    const size = `рисуй под поле карточки на телефоне — viewBox не шире ${CARD.w} и не выше ${CARD.h}`;
    if (!x.wide) notes.push({ sign: "рисунок", text: `в секции, которая ждёт слова, нет рисунка: человек проверяет рисунок, а не текст — нарисуй её смысл, строки оставь короткими подписями; ${size}`, part: x.id });
    if ((x.wide ?? 0) > CARD.w) notes.push({ sign: "ширина", text: `рисунок шириной ${x.wide} в секции, которая ждёт слова: ${size}, блоки шире ставь столбцом`, part: x.id });
    // пара «рисунок ↔ текст»: человек смотрит рисунок, агент читает подписи и пояснения — расхождение ловит запись, а не человек
    const q = (l: string[]) => l.slice(0, 3).map((c) => `«${cut(c)}»`).join(", ") + (l.length > 3 ? ` и ещё ${l.length - 3}` : "");
    if (x.loose?.length) notes.push({ sign: "подпись", text: `${x.loose.length > 1 ? "подписи" : "подпись"} ${q(x.loose)} на рисунке — вне узла с пояснением: агент получает ${x.loose.length > 1 ? "их строками" : "её строкой"} без связи, человеку не на что нажать — внеси в узел (элемент с data-tip), к которому ${x.loose.length > 1 ? "они относятся" : "она относится"}, или дай узлу с ${x.loose.length > 1 ? "ними" : "ней"} своё пояснение`, part: x.id });
    for (const e of (x.echo ?? []).slice(0, 3)) notes.push({ sign: "пояснение", text: `пояснение «${cut(e.tip)}» повторяет подпись узла «${cut(e.caps)}»: напиши, чего на рисунке не видно, — причину, условие, пример — или убери пояснение`, part: x.id });
    // рисунок есть, а смысл остался в тексте: человек смотрит рисунок, абзацы рядом он не читает
    const out = (x.out ?? 0) - titleOf(x.words).length;
    if (x.wide && out > TEXT_MAX && out > (x.pic ?? 0)) notes.push({ sign: "текст", text: `в секции ${out} знаков текста вне рисунка при ${x.pic ?? 0} на нём и мере ${TEXT_MAX}: человек проверяет рисунок, а не абзацы — перенеси смысл в узлы рисунка и их пояснения, подробности — в рабочую секцию`, part: x.id });
    if ((x.tall ?? 0) > CARD.h) notes.push({ sign: "высота", text: `рисунок высотой ${x.tall} в секции, которая ждёт слова: ${size}; не входит — раздели секцию или вынеси подробности в рабочую`, part: x.id });
  }
  if (o.line.length > LINE_MAX) notes.push({ sign: "описание", text: `строка документа в индексе проекта — ${o.line.length} знаков при мере ${LINE_MAX}: описание (meta description) — одна строка, что документ несёт, а не его пересказ` });
  for (const tag of o.strange) notes.push({ sign: "тег", text: `тега «${tag}» в словаре устава проекта нет: по нему документ не достанется ни одной сессии — исправь тег или добавь его в устав (tags)` });
  for (const id of o.reasonless) notes.push({ sign: "причина", text: "часть предложена без слов человека: если её начали его слова, назови их дословно в words — они станут её причиной; иначе назови причину в словах самой части: два случая, где без этого правила вышла ошибка", part: id });
  return notes;
}
