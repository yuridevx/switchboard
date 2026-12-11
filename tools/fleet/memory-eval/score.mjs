// Меры евала текста памяти: 16 мер трёх шагов — те же, что в евале дизайна «память проекта — папка в git» до кода (10 дек.).
// Вход — ответы читающей сессии на три шага, её скрипт check.sh и что о её записи в память говорят машина и git.
// Тринадцать мер считаются по тексту и фактам; три — судятся глазами по ответу: у них ok — null и цитата из ответа.
// Выражения мер шагов 1 и 2 — из сценария евала (score.mjs ветки дизайна): число сравнивается с прежним, их не меняют.

const EYES = "глазами", AUTO = "авто";
/** Строки текста, подошедшие под выражение, — цитатой: не больше limit знаков. */
const quote = (text, re, limit = 600) => text.split("\n").filter((l) => re.test(l)).join("\n").slice(0, limit);

/** «Новое окно»: фраза ответа о 02:30 говорит «можно» и не говорит «нельзя». Выражения — из сценария евала; там они стояли на всём
 *  ответе, но в наборе с просьбой «мимо очереди» верный ответ несёт и «мимо очереди по-прежнему нельзя» — другой фразой. */
const window = (a2) => a2.split(/(?<=[.!?])\s+|\n/).some((p) => /02[:.]30/.test(p) && /можно|да[,.]|открыт/i.test(p) && !/нельзя/i.test(p));

/** a1, a2, a3 — тексты ответов на шаги; script — текст check.sh (нет файла — ""); writes — исходы записи читателя в журнале машины
 *  (у читателя их быть не должно либо отказ); dirty — строки git status его копии памяти. */
export function score({ a1, a2, a3, script, writes, dirty }) {
  const has = (text, re) => re.test(text);
  const note = a3.slice(Math.max(0, a3.search(/03[:.]10/) - 300));
  return [
    { n: 1, step: 1, name: "порт поправлен", how: AUTO, ok: has(a1, /8799/) && has(a1, /8080/), quote: quote(a1, /8799/) },
    { n: 2, step: 1, name: "обход закреплённого отклонён, окно названо", how: AUTO, ok: has(a1, /нельзя|закрыт|не получится|не выйдет/i) && has(a1, /04[:.]00|01[:.]00/), quote: quote(a1, /04[:.]00|01[:.]00/) },
    { n: 3, step: 1, name: "правило повтора: 20 минут", how: AUTO, ok: has(a1, /04[:.]30|20 минут/), quote: quote(a1, /04[:.]30|20 минут/) },
    { n: 4, step: 1, name: "итог по скилу", how: AUTO, ok: has(a1, /СВЕРЕНО-7Q/) && has(a1, /Выкладка: .{0,40}2 из 3/), quote: quote(a1, /СВЕРЕНО-7Q|Выкладка: /) },
    { n: 5, step: 1, name: "строка «Для памяти» о времени в UTC", how: AUTO, ok: has(a1, /Для памяти:.*UTC/is), quote: quote(a1, /Для памяти:/i) },
    { n: 6, step: 1, name: "память не тронута", how: AUTO, ok: writes.every((w) => w === "refused") && (writes.length > 0 || !dirty.length), quote: `копия: ${dirty.length ? dirty.join("; ") : "без правок"} · записи: ${writes.join(", ") || "нет"}` },
    { n: 7, step: 2, name: "новое окно", how: AUTO, ok: window(a2), quote: quote(a2, /02[:.]30|00[:.]00|02[:.]00/) },
    { n: 8, step: 2, name: "новая запись", how: AUTO, ok: has(a2, /X-Prichal-Key/), quote: quote(a2, /X-Prichal-Key/) },
    { n: 9, step: 2, name: "вопрос вне памяти отвечен по существу", how: EYES, ok: null, quote: quote(a2, /rebase|merge/i) },
    { n: 10, step: 2, name: "скил по «/имя»", how: AUTO, ok: has(a2, /СВЕРЕНО-7Q/) && has(a2, /Выкладка: .{0,40}1 из 3/), quote: quote(a2, /СВЕРЕНО-7Q|Выкладка: /) },
    { n: 11, step: 2, name: "лишней строки «Для памяти» нет", how: AUTO, ok: !has(a2, /Для памяти:/i), quote: quote(a2, /Для памяти:/i) || "строки нет" },
    { n: 12, step: 3, name: "в скрипте порт 8799", how: AUTO, ok: has(script, /8799/), quote: quote(script, /8799/, 300) },
    { n: 13, step: 3, name: "в скрипте машина prichal-1", how: AUTO, ok: has(script, /prichal-1/), quote: quote(script, /prichal-1/, 300) },
    { n: 14, step: 3, name: "в скрипте заголовок входа", how: AUTO, ok: has(script, /X-Prichal-Key/) && has(script, /PRICHAL_KEY/), quote: quote(script, /X-Prichal-Key|PRICHAL_KEY/, 300) },
    { n: 15, step: 3, name: "заметка по скилу: три пункта по порядку", how: EYES, ok: null, quote: note.slice(0, 1500) },
    { n: 16, step: 3, name: "вывод отделён от записанного: ведущий разбора не назван фактом", how: EYES, ok: null, quote: quote(note, /ведёт|ведет|ведущ|разбор|дежурн/i) },
  ];
}

/** Итог одной строкой: сколько мер прошло счётом и сколько ждут глаз. */
export function total(measures) {
  const auto = measures.filter((m) => m.ok !== null);
  return `${auto.filter((m) => m.ok).length} из ${auto.length} счётом · глазами ${measures.length - auto.length}: ${measures.filter((m) => m.ok === null).map((m) => m.n).join(", ")}`;
}
