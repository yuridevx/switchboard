// Вид разговора текстом — тому, кто его продолжит, не имея о нём своей памяти: вложение в первый ход. Разговор ведёт другая модель либо та же,
// чья память пропала. Форма одна для любого харнеса: её читает модель, а не программа. Записи — видимые (отметки отката уже применены), по порядку.
import { denialOf, type FileNote, type TalkRecord } from "./contracts/talk.ts";

/** Вид входящего, которым машина просит прежнюю модель записать суть разговора перед её сменой. */
export const GIST = "gist";
/** Место под вид, знаков, когда окно модели каталог не называет: столько же токенов в наименьшем окне моделей флота. */
export const ROOM = 200_000;
/** Итог инструмента в виде — не длиннее, знаков: модель видит начало и номер записи, где он целиком. */
const RESULT_MAX = 2000;
/** Место под строку о пропущенном: она входит в предел. */
const NOTE_MAX = 300;

/** Что удержать, когда разговор сменяет его пересказ, — одно на смену модели и на сжатие. Дословно — проба 23 дек. 2026 на семи разговорах по 900 тысяч
 *  токенов, 105 вопросов, слепой судья: после трёх сжатий верных ответов 65 % против 50 без этих слов. */
const KEEP = `Сверх обычных разделов дай пять отдельных, каждый пункт — одной строкой, и не опускай в них ничего действующего:
«Запреты и условия» — что нельзя, что можно только при условии или до часа, чьё не трогать; кто сказал.
«Обещано» — что, кому и когда.
«Отвергнуто» — вариант и почему.
«Доказано» — вывод и число, чем снято.
«Числится» — за мной и поручено другим: тикеты, ветки, запросы, чего ждут.
Из прежней сводки перенеси в эти разделы всё, что ещё действует: сама она исчезнет. Сделанное до конца и отменённое не пиши.`;
/** Указание к сжатию: его программа модели добавляет к своей просьбе о сводке. */
export const COMPACT_ASK = `Сводку прочтёт та же сессия и продолжит работу без этого разговора. ${KEEP}`;
/** Просьба к прежней модели: последним своим ходом записать суть разговора. */
export const GIST_ASK = `Разговор продолжит другая модель: она не видела ни одного его слова и получит от тебя только этот текст и последний ход. Без инструментов напиши ей суть, чтобы она продолжила с того же места: чего хочет человек (его слова — дословно), что решено и почему, что сделано, что осталось и что дальше; имена файлов, числа, адреса и имена — точно. Пустого не пиши. ${KEEP}`;

/** text — вид с заголовком и концом; пусто — давать нечего. records — сколько записей в нём дословно, of — сколько их в разговоре. gist — вид
 *  начинается с сути, которую записала прежняя модель. untold — сколько записей до последнего хода ни одна сводка не пересказала: они пришли
 *  бы дословно или не вошли; ноль — просить суть незачем. */
export type View = { text: string; records: number; of: number; gist: boolean; untold: number };

/** Заголовок: по нему модель понимает, что это её прошлое, а не просьба. */
const headOf = (what: string) => `Это твой разговор до этого места: ${what}. Ты его продолжаешь; сделанное в нём сделано. Ответа он не ждёт.`;
/** Заголовок вида у вернувшейся модели: своё она помнит, а здесь — только то, что было без неё. */
export const VIEW_BACK = "Пока тебя не было, разговор вела другая модель. Вот что было с места, где ты остановилась; сделанное в нём сделано.";
/** Заголовок вида у той же модели, чья память короче разговора: компьютер погиб после снимка. */
export const VIEW_LAG = "Твоя память кончается раньше, чем этот разговор. Вот что в нём было дальше: слова людей, твои ответы, твои вызовы и их итоги; сделанное в нём сделано.";
export const VIEW_HEAD = headOf("слова людей, твои ответы, твои вызовы и их итоги"), VIEW_BRIEF = headOf("суть, которую записала прежняя модель, и последний ход");
/** Конец: без границы модель принимала новое сообщение, похожее на реплики вида, за его продолжение и не отвечала на него
 *  (живой флот 3 дек.: после перевода обратно ответили на новое 7 раз из 9). */
export const VIEW_TAIL = "Конец записи. Дальше — новое сообщение: ответь на него.";

/** Где прочесть пропущенное: записи до места r его разговора. Номер разговора, а не позывной: у копии прошлое лежит в исходном разговоре. */
const address = (r: TalkRecord) => `дословно — session_history {"talk": "${r.talk}", "before": ${r.seq}, "limit": 50}. Спросят о том, чего здесь нет, — сначала прочти`;

/** Файл сообщения: место от папки сессии; там его нет — так и сказано, места запись не называет — имя. */
const fileLine = (f: FileNote, has: (path: string) => boolean) => `[приложено: ${!f.path ? f.name : has(f.path) ? f.path : `${f.name} — на этой машине файла нет`}]`;

/** Запись строками вида; пусто — в вид она не идёт. Рассуждения модели и работа субагентов в него не идут. */
function lineOf(r: TalkRecord, has: (path: string) => boolean, who: string): string {
  // просьба о сути — слова Host, а не разговора
  if (r.under || (r.kind === "in" && r.tag?.kind === GIST)) return "";
  if (r.kind === "in") return [`[${r.from ?? "человек"}] ${r.text}`, ...(r.files ?? []).map((f) => fileLine(f, has))].join("\n");
  if (r.kind === "out") return r.parts.flatMap((p) => (p.t === "text" && p.text.trim() ? [`[${who}] ${p.text}`] : p.t === "call" ? [`[вызов ${p.tool} · ${p.id}] ${JSON.stringify(p.input)}`] : [])).join("\n");
  const no = r.kind === "mark" && r.what === "answer" && denialOf(r);
  if (no) return `[вызов ${r.id} отклонён человеком${no.why ? `: ${no.why}` : ""}]`;
  if (r.kind !== "tool") return "";
  const how = r.error ? " · ошибка" : "";
  const text = r.text.length > RESULT_MAX ? `${r.text.slice(0, RESULT_MAX)}… [обрезано, всего ${r.text.length} знаков; целиком — запись ${r.seq}]` : r.text;
  return [`[итог ${r.id}${how}] ${text}`, ...(r.pics?.length ? ["[в итоге была картинка]"] : [])].join("\n");
}

/** Суть разговора, которую записала прежняя модель: записи одного хода → её текст. Ход взял чужое сообщение, прерван или кончился сбоем —
 *  сути в нём нет, и половина за неё не идёт. */
export function gistOf(turn: TalkRecord[]): string | undefined {
  const asks = turn.filter((r) => r.kind === "in"), end = turn.at(-1);
  if (!asks.length || asks.some((r) => r.tag?.kind !== GIST) || end?.kind !== "end" || end.stop !== "done") return undefined;
  return turn.flatMap((r) => (r.kind === "out" && !r.under ? r.parts.flatMap((p) => (p.t === "text" ? [p.text] : [])) : [])).join("\n").trim() || undefined;
}

type Turn = { from: number; to: number; gist: boolean; answered: boolean };
/** Ходы разговора: ход кончается записью конца либо сменой процесса — тогда конца у него нет; что стоит после последней — ход, который не кончился. */
function turnsOf(records: TalkRecord[]): Turn[] {
  const turns: Turn[] = [];
  for (let from = 0, i = 0; i < records.length; i++) {
    const r = records[i]!;
    if (r.kind !== "end" && !(r.kind === "mark" && (r.what === "open" || r.what === "clear")) && i < records.length - 1) continue;
    const own = records.slice(from, i + 1);
    turns.push({ from, to: i + 1, gist: own.some((r) => r.kind === "in") && own.every((r) => r.kind !== "in" || r.tag?.kind === GIST), answered: own.some((r) => r.kind === "out" && !r.under) });
    from = i + 1;
  }
  return turns;
}

/** Самая свежая сводка: суть, которую записала прежняя модель, либо текст сжатия, — и место, до которого она сказана. */
function briefOf(records: TalkRecord[], turns: Turn[]): { text: string; at: number; gist: boolean } | undefined {
  const pressed = records.findLastIndex((r) => r.kind === "mark" && r.what === "compact" && !!r.text);
  const mark = records[pressed];
  for (const t of turns.toReversed()) {
    if (!t.gist || t.to <= pressed) continue;
    const text = gistOf(records.slice(t.from, t.to));
    if (text) return { text, at: t.to, gist: true };
  }
  return mark?.kind === "mark" && mark.what === "compact" ? { text: mark.text!, at: pressed + 1, gist: false } : undefined;
}

/** Вид разговора: свежая сводка, последний ход и всё, что после сводки; сводки нет — весь разговор. Не вошло в room знаков — начало (первое
 *  входящее и ответ на него), строка о пропущенном и конец. has — есть ли файл по пути от папки сессии; back — харнес того, кто свою
 *  часть разговора помнит: ответы другого харнеса в нём не его. */
export function transcript(records: TalkRecord[], room = ROOM, has: (path: string) => boolean = () => true, back?: string): View {
  const turns = turnsOf(records), brief = briefOf(records, turns);
  const alien = (r: TalkRecord) => back !== undefined && r.kind === "out" && r.harness !== back;
  const asked = new Set(turns.filter((t) => t.gist).flatMap((t) => records.slice(t.from, t.to)));
  const last = turns.findLast((t) => !t.gist && t.answered);
  const start = brief ? Math.min(brief.at, last?.from ?? brief.at) : 0;
  const items = records.flatMap((r, i) => {
    const text = asked.has(r) ? "" : lineOf(r, has, alien(r) ? "другая модель" : "ты");
    return text ? [{ r, text, i, in: i >= start }] : [];
  });
  const body = items.filter((x) => x.in), of = items.length;
  const past = { of, gist: !!brief?.gist, untold: items.filter((x) => x.i >= (brief?.at ?? 0) && x.i < (last?.from ?? 0)).length };
  if (!body.length && !brief) return { text: "", records: 0, ...past };
  const left = body.length < of ? (body[0]?.r ?? records.at(-1)!) : undefined;
  // сводка длиннее половины места уступает другую половину последнему ходу: без него новая модель не знает, на чём остановились
  const told = brief && brief.text.length > room / 2 ? `${brief.text.slice(0, room / 2)}… [сводка обрезана, всего ${brief.text.length} знаков]` : brief?.text;
  const top = [back !== undefined ? (records.some(alien) ? VIEW_BACK : VIEW_LAG) : brief ? VIEW_BRIEF : VIEW_HEAD, "", ...(brief ? [...(left ? [`[это суть; ${address(left)}]`] : []), told!, ""] : [])];
  const view = (lines: string[], count: number): View => ({ text: [...top, ...lines, "", VIEW_TAIL].join("\n"), records: count, ...past });
  const size = (lines: string[]) => lines.reduce((n, l) => n + l.length + 1, 0);
  const space = room - size(top) - size(["", VIEW_TAIL]);
  if (size(body.map((x) => x.text)) <= space) return view(body.map((x) => x.text), body.length);
  // не вошло: слова, с которых всё началось, и последний ответ того же хода — если конец разговора после них ещё есть куда поставить
  const first = body.slice(0, 1), stop = body.findIndex((x, i) => i > 0 && x.r.kind === "in");
  const reply = body.slice(1, stop < 0 ? 0 : stop).findLast((x) => x.r.kind === "out");
  if (reply) first.push(reply);
  const opening = size(first.map((x) => x.text)) <= space / 4 ? first : [];
  let free = space - size(opening.map((x) => x.text)) - NOTE_MAX, keep = body.length;
  while (keep > opening.length && size([body[keep - 1]!.text]) <= free) free -= size([body[--keep]!.text]);
  // последняя запись одна длиннее места — её конец
  const tail = body.at(-1)!, end = keep === body.length ? [{ ...tail, text: `…${tail.text.slice(tail.text.length - Math.max(free - 2, 0))}` }] : body.slice(keep);
  const given = opening.filter((x) => !end.some((y) => y.r === x.r));
  return view([...given.map((x) => x.text), `[пропущено записей: ${body.length - given.length - end.length}; ${address(end[0]!.r)}]`, ...end.map((x) => x.text)], given.length + end.length);
}
