// Время и числа словами.
const two = (n: number) => String(n).padStart(2, "0");

export function hhmm(t: number | Date = new Date()) {
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}
export const day = (t: number) => new Date(t).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
const MONTH = ["янв", "фев", "мар", "апр", "ма", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const HOUR = /(?:\b(\d{4})-(\d\d)-(\d\d)[ T]|\b(\d{1,2}) (янв(?:аря)?|фев(?:раля)?|мар(?:та)?|апр(?:еля)?|ма[йя]|июн[ья]?|июл[ья]?|авг(?:уста)?|сен(?:т(?:ября)?)?|окт(?:ября)?|ноя(?:б(?:ря)?)?|дек(?:абря)?)\.?,? )?\b(\d{1,2}):(\d{2}) ?(?:UTC|Z)\b/g;
/** Час по Гринвичу в словах службы и сессий — часом того, кто их читает: ночью сменится и день, поэтому дата переводится вместе с часом; даты не было —
 *  только час. Правило одно на «Историю» и строки тикета. */
export const localWord = (text: string) => text.replace(HOUR, (_, y?: string, mo?: string, d?: string, dd?: string, mm?: string, h = "0", min = "0") => {
  const now = new Date(), month = mo ? Number(mo) - 1 : mm ? MONTH.findIndex((x) => mm.startsWith(x)) : now.getUTCMonth(), at = Date.UTC(Number(y ?? now.getUTCFullYear()), month, Number(d ?? dd ?? now.getUTCDate()), Number(h), Number(min));
  return `${d || dd ? `${day(at)} ` : ""}${hhmm(at)}`;
});

/** Годных аккаунтов нет: в этот час лимит сбросится, и сессия продолжит сама. */
export const limitWait = (t: number) => `ждёт сброса лимита до ${resetWord(t)}`;
/** Отдых непрерывной сессии: до какого часа или условия и что она проверит, проснувшись; отдых поставила машина — text пуст. */
export const restWord = (r: { until: number; when?: string; text: string }) => `отдыхает до ${resetWord(r.until)}${r.when ? ` или ${r.when}` : ""}${r.text && ` · ${r.text}`}`;

/** Сколько прошло: коротко, для строки списка. */
export function ago(t: number, now = Date.now()) {
  const min = Math.round((now - t) / 60_000);
  if (min < 1) return "сейчас";
  if (min < 60) return `${min} мин`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} ч`;
  return day(t);
}
/** Когда это было, внутри фразы: «12 мин назад»; дальше суток — датой. */
export const back = (t: number, now = Date.now()) => ago(t, now).replace(/(мин|ч)$/, "$1 назад");
/** Сколько длится — коротко и дольше суток: «14 ч», «8 дн». */
export const lasts = (t: number, now = Date.now()) => { const h = (now - t) / 3_600_000; return h < 1 ? ago(t, now) : h < 48 ? `${Math.floor(h)} ч` : `${Math.floor(h / 24)} дн`; };
export function duration(time: number) {
  const s = Math.round(time / 1000);
  const min = Math.floor(s / 60);
  if (!min) return `${s} с`;
  if (min >= 60) return min % 60 ? `${Math.floor(min / 60)} ч ${min % 60} мин` : `${Math.floor(min / 60)} ч`;
  return s % 60 ? `${min} мин ${s % 60} с` : `${min} мин`;
}
export function plural(n: number, one: string, few: string, many: string) {
  const [units, tens] = [n % 10, n % 100];
  if (units === 1 && tens !== 11) return one;
  return units >= 2 && units <= 4 && (tens < 12 || tens > 14) ? few : many;
}
/** Сколько календарных дней от одного часа до другого: вчера — минус один. */
export const daysTo = (t: number, now = Date.now()) => Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
/** День, когда наступит: сегодня — пусто, завтра — словом, ближайшие шесть дней — день недели, дальше — дата. Считаются дни, а не часы: через неделю день недели
 *  тот же, что сегодня, и «ср» в среду читалось бы как сегодняшнее. */
export function dueDay(t: number, now = Date.now()) {
  const days = daysTo(t, now);
  return days === 0 ? "" : days === 1 ? "завтра" : days > 1 && days < 7 ? new Date(t).toLocaleDateString("ru-RU", { weekday: "short" }) : day(t);
}
/** Когда наступит — сброс лимита, конец отдыха или срока: день и час, сегодня — только час. */
export const resetWord = (t: number, now = Date.now()) => `${dueDay(t, now)} ${hhmm(t)}`.trim();
/** Остаток до t коротко: «2д 5ч», «5ч 12м», «12м». */
export function leftWord(t: number, now = Date.now()) {
  const min = Math.max(0, Math.round((t - now) / 60_000));
  const [d, h, m] = [Math.floor(min / 1440), Math.floor((min % 1440) / 60), min % 60];
  return d ? `${d}д ${h}ч` : h ? `${h}ч ${m}м` : `${m}м`;
}
export const num = (n: number) => n.toLocaleString("ru-RU");
/** Доллары: «$0,10», «$1 204,50». */
export const usd = (n: number) => "$" + n.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const kilo = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} млн` : n >= 1000 ? `${Math.round(n / 1000)} тыс` : String(n));

/** Число со словом в нужной форме — одна функция на всю страницу. */
export const count = (n: number, one: string, few: string, many: string) => `${n} ${plural(n, one, few, many)}`;
export const nPoints = (n: number) => count(n, "точка", "точки", "точек");
export const nActions = (n: number) => count(n, "действие", "действия", "действий");
export const nMachines = (n: number) => count(n, "машина", "машины", "машин");
export const nSessions = (n: number) => count(n, "сессия", "сессии", "сессий");

/** День словами для заголовка группы: «Сегодня», «Вчера», иначе «4 нояб.». */
export function dayWord(t: number, now = Date.now()) {
  const days = daysTo(t, now);
  return days === 0 ? "Сегодня" : days === -1 ? "Вчера" : day(t);
}
/** Разложить по дням, свежие выше: [[день словами, строки], …]. Порядок строк внутри дня сохраняется. */
export function byDay<T>(list: T[], at: (x: T) => number, now = Date.now()): Array<[string, T[]]> {
  const out: Array<[string, T[]]> = [];
  for (const x of list) {
    const w = dayWord(at(x), now);
    const last = out.at(-1);
    if (last && last[0] === w) last[1].push(x);
    else out.push([w, [x]]);
  }
  return out;
}
/** Байты словами. */
export const bytesWord = (n: number) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1).replace(".", ",")} ГБ` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1).replace(".", ",")} МБ` : n >= 1024 ? `${Math.round(n / 1024)} КБ` : `${n} Б`);
