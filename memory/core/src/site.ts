// Страница сайта глазами человека: меры, по которым проверка называет автору замечания. Человек смотрит рисунок и пробегает
// страницу глазами: текст вместо рисунка, таблицу на виду, подпись без пояснения и служебные имена он возвращает автору просьбой —
// мера говорит это автору раньше. чьё: код — меры проверки сайта службы на день переноса.
import { oneLine as flat, walk } from "./markup.ts";
import { type Note, SERVICE, TEXT_MAX } from "./notes.ts";

const cut = (s: string) => (s.length > 60 ? `${s.slice(0, 60)}…` : s);
const some = (l: string[]) => l.slice(0, 3).map((c) => `«${cut(c)}»`).join(", ") + (l.length > 3 ? ` и ещё ${l.length - 3}` : "");

/** Замечания к странице сайта: path — её путь. Блок страницы — элемент с data-block; свёрнутое (details) — доказательства,
 *  их человек открывает сам, в счёт они не идут; пояснение узла (data-tip) — тоже. Рисунок — svg либо элемент с data-pic: кусочек экрана,
 *  полоска, дорога, собранные из блоков стиля; его ставит сама страница, и пояснение в нём — где есть что пояснить. Лист карты
 *  (svg с data-sheet) сверяет тот, кто его рисует: у широкого и узкого листа id общие нарочно, а пояснение стоит, где есть подробности. */
export function siteNotes(html: string, path: string): Note[] {
  type Block = { id: string; pic: string; out: string; long: string };
  type El = { hidden: boolean; svg: boolean; sheet: boolean; pic: boolean; tip: boolean; text: boolean; block: Block | null };
  const ids = new Set<string>(), twice = new Set<string>();
  const blocks: Block[] = [], inBlock: Block[] = [], loose: string[] = [], lines: string[] = [], open: El[] = [];
  // счётчики вложенности: скрытое (style, script, свёрнутое) в счёт не идёт; pic — внутри рисунка из блоков; tip — внутри узла с пояснением; sheet — внутри листа карты
  let skip = 0, svg = 0, sheet = 0, pic = 0, tip = 0, tables = 0, label = "", line = "";
  // long — самый длинный абзац блока вне рисунка: его начало замечание «текст» называет автору
  const end = () => { const t = flat(line); line = ""; if (!t) return; lines.push(t); if (!pic) for (const b of inBlock) if (t.length > b.long.length) b.long = t; };
  walk(html, 0, {
    open(tag) {
      const el: El = {
        hidden: ["style", "script", "details", "title", "desc"].includes(tag.name), svg: tag.name === "svg", sheet: tag.name === "svg" && tag.attrs.has("data-sheet"), pic: tag.attrs.has("data-pic"),
        tip: tag.attrs.has("data-tip"), text: tag.name === "text" && svg > 0, block: null,
      };
      if (el.sheet) sheet++;
      const named = tag.attrs.get("id");
      if (named && !sheet) (ids.has(named) ? twice : ids).add(named);
      const id = tag.attrs.has("data-block") ? tag.attrs.get("id") ?? "" : null;
      if (tag.name === "table" && !skip) tables++;
      if (!svg) end();
      if (el.hidden) skip++;
      if (el.svg) svg++;
      if (el.pic) pic++;
      if (el.tip) tip++;
      if (el.text) label = "";
      if (id !== null && !skip) { el.block = { id, pic: "", out: "", long: "" }; blocks.push(el.block); inBlock.push(el.block); }
      open.push(el);
    },
    close() {
      const el = open.pop()!;
      if (el.text && !skip && !tip && !pic && !sheet && flat(label)) loose.push(flat(label));
      if (!svg || el.svg) end();
      if (el.hidden) skip--;
      if (el.svg) svg--;
      if (el.sheet) sheet--;
      if (el.pic) pic--;
      if (el.tip) tip--;
      if (el.block) inBlock.splice(inBlock.indexOf(el.block), 1);
    },
    text(chunk) {
      if (skip) return;
      if (svg) label += chunk; else line += chunk;
      for (const b of inBlock) { if (svg || pic) b.pic += chunk; else b.out += chunk; }
    },
  }, { html: true });
  end();
  const notes: Note[] = [], at = `страница ${path}`;
  for (const b of blocks) {
    const out = flat(b.out).length, pic = flat(b.pic).length;
    if (out <= TEXT_MAX || out <= pic) continue;
    // автору — цель числом и место лишнему: пояснение по клику в счёт не идёт; назван абзац, с которого начать
    const over = out - TEXT_MAX, head = b.long.length > 40 ? `${b.long.slice(0, 40)}…` : b.long;
    const where = pic ? "пояснение по клику узла рисунка (data-tip)" : "пояснение по клику — атрибут data-tip на заголовке или строке блока, рисунок для него не нужен";
    const what = b.long.length >= over
      ? `сократи текст на ${over} или убери в пояснение абзац «${head}» (${b.long.length} знаков) — этого хватит`
      : `убери в пояснение абзац «${head}» (${b.long.length} знаков), остальное — в пояснения других строк или в <details>: свёрнутое в счёт не идёт`;
    notes.push({ sign: "текст", path, section: b.id, text: `${at}, блок «${b.id}»: вне рисунка ${out} знаков, мера ${TEXT_MAX} — лишних ${over}. Место лишнему — ${where}: ${what}` });
  }
  if (twice.size) notes.push({ sign: "повтор", path, text: `${at}: id ${some([...twice])} стоит у нескольких элементов — комментарий, ссылка и скрипт найдут только первый. Дай каждому свой` });
  if (tables) notes.push({ sign: "таблица", path, text: `${at}: ${tables > 1 ? `таблиц на виду — ${tables}` : "таблица на виду"} — таблицу человек не читает: нарисуй её смысл, а саму сверни в доказательства (details)` });
  // десятки подписей одного рисунка (ось, шкала) — одно замечание с числом и путём на весь ряд
  if (loose.length > 3) notes.push({ sign: "подпись", path, text: `${at}: подписи рисунка вне узла с пояснением — ${loose.length}: ${some(loose)}. Человек нажимает на подпись и ждёт пояснения. Каждую отдельно не размечай: оберни ряд однотипных подписей (ось, шкала, строки) в одну группу <g data-tip="…"> — одно пояснение закрывает все подписи группы` });
  else if (loose.length) notes.push({ sign: "подпись", path, text: `${at}: ${loose.length > 1 ? "подписи" : "подпись"} ${some(loose)} — вне узла с пояснением: человек нажимает на узел и ждёт, что тот объяснит себя. Дай узлу пояснение (data-tip) или внеси подпись в узел, к которому она относится` });
  const all = new RegExp(SERVICE.source, "gu");
  const service = [...new Set(lines.flatMap((l) => [...l.matchAll(all)].map((m) => m[0])))];
  if (service.length) notes.push({ sign: "служебное", path, text: `${at}: ${some(service)} — путь, имя инструмента или номер тикета на виду: человек по ним не пойдёт. Назови вещь человеческим именем, источник перенеси в пояснение узла` });
  return notes;
}
