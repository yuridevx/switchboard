// Страница глазами человека: меры, по которым запись называет автору замечания, — без модели и без состояния. Человек смотрит
// рисунок и пробегает страницу глазами (правила «Страницы для владельца»): текст вместо рисунка, таблицу на виду, подпись без
// пояснения и служебные имена он возвращает автору просьбой — мера говорит это автору раньше, при выкладке.
// Меры общие для документа и сайта живут здесь: документ берёт отсюда порог текста и шаблон служебного, сайт — замечания страницы.
import type { Note } from "@sb/protocol";

/** Мера «текст»: сколько знаков вне рисунка блок страницы несёт без замечания. Подобрана на 134 секциях трёх проектов (срез
 *  2 дек.): при 300 мера молчит на пяти секциях с текстом рядом с рисунком, которые человек принял (205–281 знак), и срабатывает
 *  на четырёх ждущих (321–427). */
export const TEXT_MAX = 300;
/** Служебное в видимом тексте: путь к файлу, имя инструмента флота, номер тикета — человек по ним не пойдёт. Путь начинается
 *  с границы слова: без неё длинное слово (данные в странице) разбирается заново с каждой своей буквы — минуты вместо миллисекунд. */
export const SERVICE = /(?:~|\.{1,2})?\/[\w.-]+(?:\/[\w.-]+)+|(?<![\w-])[\w-]+(?:\/[\w.-]+)+\.[a-z]{1,5}(?![\p{L}\d])|(?<![\p{L}\d_])[a-z]+(?:_[a-z]+)+(?![\p{L}\d_])|(?<![\p{L}\d-])(?=[a-z0-9]*[a-z])(?=[a-z0-9]*\d)[a-z0-9]{4,}-\d+(?![\p{L}\d-])/u;

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const cut = (s: string) => (s.length > 60 ? `${s.slice(0, 60)}…` : s);
const some = (l: string[]) => l.slice(0, 3).map((c) => `«${cut(c)}»`).join(", ") + (l.length > 3 ? ` и ещё ${l.length - 3}` : "");

/** Замечания к странице сайта: path — её путь в сайте. Блок страницы — элемент с data-block; свёрнутое (details) — доказательства,
 *  их человек открывает сам, в счёт они не идут; пояснение узла (data-tip) — тоже. Выкладку замечания не останавливают. */
export async function siteNotes(html: string, path: string): Promise<Note[]> {
  type Block = { id: string; pic: string; out: string; long: string };
  const blocks: Block[] = [], open: Block[] = [], loose: string[] = [], lines: string[] = [];
  // счётчики вложенности: скрытое (style, script, свёрнутое) в счёт не идёт; tip — внутри узла с пояснением
  let skip = 0, svg = 0, tip = 0, tables = 0, label = "", line = "";
  // long — самый длинный абзац блока вне рисунка: его начало замечание «текст» называет автору
  const end = () => { const t = flat(line); line = ""; if (!t) return; lines.push(t); for (const b of open) if (t.length > b.long.length) b.long = t; };
  const rw = new HTMLRewriter().on("*", {
    element(e) {
      const tag = e.tagName.toLowerCase();
      const hidden = tag === "style" || tag === "script" || tag === "details" || tag === "title" || tag === "desc";
      const isSvg = tag === "svg", hasTip = e.getAttribute("data-tip") !== null, isText = tag === "text" && svg > 0;
      const id = e.getAttribute("data-block") !== null ? e.getAttribute("id") ?? "" : null;
      if (tag === "table" && !skip) tables++;
      if (!svg) end();
      if (hidden) skip++;
      if (isSvg) svg++;
      if (hasTip) tip++;
      if (isText) label = "";
      const mine = id !== null && !skip ? { id, pic: "", out: "", long: "" } : null;
      if (mine) { blocks.push(mine); open.push(mine); }
      const close = () => {
        if (isText && !skip && !tip && flat(label)) loose.push(flat(label));
        if (!svg || isSvg) end();
        if (hidden) skip--;
        if (isSvg) svg--;
        if (hasTip) tip--;
        if (mine) open.splice(open.indexOf(mine), 1);
      };
      try { e.onEndTag(close); } catch { close(); }
    },
    text(t) {
      if (skip) return;
      if (svg) label += t.text; else line += t.text;
      for (const b of open) { if (svg) b.pic += t.text; else b.out += t.text; }
    },
  });
  await rw.transform(new Response(html)).arrayBuffer();
  end();
  const notes: Note[] = [], at = `страница ${path}`;
  for (const b of blocks) {
    const out = flat(b.out).length, pic = flat(b.pic).length;
    if (out <= TEXT_MAX || out <= pic) continue;
    // автору — цель числом и место лишнему: пояснение по клику в счёт не идёт; назван абзац, с которого начать. Замер 6–8 дек.:
    // блоки почти на пороге держатся (исправлено 17 из 34) — «перенеси смысл» не говорит, что именно и куда убрать
    const over = out - TEXT_MAX, head = b.long.length > 40 ? `${b.long.slice(0, 40)}…` : b.long;
    const where = pic ? "пояснение по клику узла рисунка (data-tip)" : "пояснение по клику — атрибут data-tip на заголовке или строке блока, рисунок для него не нужен";
    const what = b.long.length >= over
      ? `сократи текст на ${over} или убери в пояснение абзац «${head}» (${b.long.length} знаков) — этого хватит`
      : `убери в пояснение абзац «${head}» (${b.long.length} знаков), остальное — в пояснения других строк или в <details>: свёрнутое в счёт не идёт`;
    notes.push({ sign: "текст", text: `${at}, блок «${b.id}»: вне рисунка ${out} знаков, мера ${TEXT_MAX} — лишних ${over}. Место лишнему — ${where}: ${what}`, block: b.id });
  }
  if (tables) notes.push({ sign: "таблица", text: `${at}: ${tables > 1 ? `таблиц на виду — ${tables}` : "таблица на виду"} — таблицу человек не читает: нарисуй её смысл, а саму сверни в доказательства (details)` });
  // десятки подписей одного рисунка (ось, шкала) — одно замечание с числом и путём на весь ряд: замер 6–8 дек., рисунок с 78
  // подписями прошёл шесть выкладок без правки — «дай узлу пояснение» на каждую подпись автор не делает
  const tail = "вне узла с пояснением: человек нажимает на узел и ждёт, что тот объяснит себя";
  if (loose.length > 3) notes.push({ sign: "подпись", text: `${at}: подписи рисунка вне узла с пояснением — ${loose.length}: ${some(loose)}. Человек нажимает на подпись и ждёт пояснения. Каждую отдельно не размечай: оберни ряд однотипных подписей (ось, шкала, строки) в одну группу <g data-tip="…"> — одно пояснение закрывает все подписи группы` });
  else if (loose.length) notes.push({ sign: "подпись", text: `${at}: ${loose.length > 1 ? "подписи" : "подпись"} ${some(loose)} — ${tail}. Дай узлу пояснение (data-tip) или внеси подпись в узел, к которому она относится` });
  const all = new RegExp(SERVICE.source, "gu");
  const service = [...new Set(lines.flatMap((l) => [...l.matchAll(all)].map((m) => m[0])))];
  if (service.length) notes.push({ sign: "служебное", text: `${at}: ${some(service)} — путь, имя инструмента или номер тикета на виду: человек по ним не пойдёт. Назови вещь человеческим именем, источник перенеси в пояснение узла` });
  return notes;
}
