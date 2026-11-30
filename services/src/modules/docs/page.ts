// Файл страницы документа глазами службы: что в нём читается без модели. Разбор — средствами площадки (HTMLRewriter), своего
// разборщика HTML нет. Из одного прохода выходит всё: шапка, части со словами, блоки текста по порядку, рабочий текст агента,
// ссылки и то, по чему служба называет замечания.
import { HEAD, type Held, type Note } from "@sb/protocol";

/** Часть на странице: слова — пояснение её элемента, а без пояснения — его текст. */
export type PagePart = { id: string; words: string; held?: Held; instead?: string };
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
/** Слова частей сравниваются без различий в пробелах. */
export const same = (a: string, b: string) => flat(a) === flat(b);

export async function readPage(html: string): Promise<Page> {
  const meta: Record<string, string> = {}, parts: PagePart[] = [], out: string[] = [], ids: string[] = [], to: string[] = [], href: string[] = [], widths: number[] = [], outside: string[] = [];
  let title = "", buf = "", work = "";
  // счётчики вложенности: текст внутри style и script в страницу не идёт; блок рабочего текста собирается отдельно;
  // title вне рисунка — имя документа, внутри рисунка — подпись для читалок, в текст не идёт
  let skip = 0, md = 0, inTitle = 0, svg = 0;
  // части, чей элемент ещё открыт и у которого нет пояснения: их слова — текст элемента
  const open: Array<{ part: PagePart }> = [];
  const flush = (tag?: string) => {
    const t = flat(buf);
    buf = "";
    if (t) out.push(tag && /^h[1-4]$/.test(tag) ? `${"#".repeat(Number(tag[1]))} ${t}` : tag === "li" ? `- ${t}` : t);
  };
  const rw = new HTMLRewriter().on("*", {
    element(e) {
      const tag = e.tagName.toLowerCase();
      if (BLOCK.has(tag)) flush();
      if (tag === "meta") { const n = e.getAttribute("name"); if (n) meta[n.toLowerCase()] = e.getAttribute("content") ?? ""; }
      const id = e.getAttribute("id"); if (id) ids.push(id);
      const dest = e.getAttribute("data-to"); if (dest) to.push(dest);
      const link = e.getAttribute("href"); if (link && tag === "a") href.push(link);
      if (tag === "svg") { const w = Number((e.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/)[2]); if (w) widths.push(w); }
      const src = tag === "script" ? e.getAttribute("src") : tag === "link" && /stylesheet/i.test(e.getAttribute("rel") ?? "") ? e.getAttribute("href") : null;
      if (src && /^(https?:)?\/\//i.test(src)) outside.push(src);
      const isMd = tag === "script" && e.getAttribute("type") === "text/markdown";
      const isSvg = tag === "svg", isTitle = tag === "title" && svg === 0, hidden = SKIP.has(tag) || (tag === "title" && svg > 0);
      if (isSvg) svg++;
      if (isMd) md++; else if (isTitle) inTitle++; else if (hidden) skip++;
      const name = e.getAttribute("data-part"), tip = e.getAttribute("data-tip");
      let mine: { part: PagePart } | null = null;
      // одно имя части на нескольких элементах (узел и его стрелки) — одна часть: её место и слова даёт первый элемент
      const seen = name ? parts.find((x) => x.id === name) : undefined;
      if (name && !skip && seen) {
        if (!seen.words && tip) seen.words = flat(tip);
      } else if (name && !skip) {
        const held = e.getAttribute("data-held"), instead = e.getAttribute("data-instead");
        const part: PagePart = { id: name, words: flat(tip ?? ""), ...(held && HELD.has(held) ? { held: held as Held } : {}), ...(instead ? { instead } : {}) };
        parts.push(part);
        out.push(MARK + name);
        if (!tip) open.push((mine = { part }));
      } else if (tip && !skip) out.push(`  · ${flat(tip)}`);
      const close = () => {
        if (BLOCK.has(tag)) flush(tag);
        if (isSvg) svg--;
        if (isMd) md--; else if (isTitle) inTitle--; else if (hidden) skip--;
        if (mine) open.splice(open.indexOf(mine), 1);
      };
      // у элемента без закрывающего тега (meta, br, img) обработчик конца не ставится: он закрыт сразу
      try { e.onEndTag(close); } catch { close(); }
    },
    text(t) {
      if (md) work += t.text;
      else if (inTitle) title += t.text;
      else if (!skip) {
        // текст элемента-части без пояснения — её слова; строкой страницы он второй раз не идёт
        if (open.length) for (const o of open) o.part.words += t.text;
        else buf += t.text;
      }
    },
  });
  await rw.transform(new Response(html)).arrayBuffer();
  flush();
  for (const p of parts) p.words = flat(p.words);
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
const SIGNS: Array<[sign: string, re: RegExp, text: string]> = [
  ["нажим", /(?:^|[^\p{L}])(ВАЖНО|НИКОГДА|ВСЕГДА|ОБЯЗАТЕЛЬНО|ОБЯЗАН[АЫ]?|НЕЛЬЗЯ|КРИТИЧНО|MUST|NEVER|ALWAYS|CRITICAL|IMPORTANT)(?![\p{L}])|!!/u, "скажи ровно и с причиной"],
  ["подпорка", /думай по шагам|шаг за шагом|step by step|не ленись|будь внимател|будь тщател/i, "сильная модель делает это сама"],
  ["история", /больше не |раньше было|(?:^|\s)(?:до|после|с) \d{1,2} (?:янв|фев|мар|апр|мая|июн|июл|авг|сен|окт|ноя|дек)|PR ?#?\d+/i, "напиши правило, как оно есть сейчас; история — в журнале документа"],
];
const cut = (s: string) => (s.length > 90 ? `${s.slice(0, 90)}…` : s);

/** Замечания к версии: механика страницы и признаки текста. Запись они не останавливают. */
export function notesOf(p: Page, o: { must: Array<{ name: string; title: string }>; known: (dest: string) => boolean; otherFixed: Array<{ id: string; doc: string; text: string }>; reasonless: string[] }): Note[] {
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
  if (twice) notes.push({ sign: "повтор", text: `фраза стоит дважды: «${cut(twice[0])}»` });
  for (const x of p.parts) {
    const dup = o.otherFixed.find((f) => f.id !== x.id && same(f.text, x.words));
    if (dup) notes.push({ sign: "повтор", text: `те же слова уже закреплены в документе ${dup.doc} (часть ${dup.id}): покажи ту часть, а не повторяй`, part: x.id });
  }
  for (const id of o.reasonless) notes.push({ sign: "причина", text: "часть предложена без слов человека: если её начали его слова, назови их дословно в words — они станут её причиной; иначе назови причину в словах самой части", part: id });
  return notes;
}
