// Мок непрерывного режима (адрес страницы: ?persist): одна сессия отдыхает до часа, другая работает двенадцатый круг, третью прервал человек.
import { Refusal, type SessionRow } from "@sb/protocol";
import { got, reply, say, text, use } from "./convo.ts";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
type Seat = { name: string; term: number } & Partial<SessionRow>;
export const persistSeats = (T: number): Seat[] => [
  { name: "shop-deploy", title: "Выкладка магазина: довести до рабочего", state: "idle", last: T - 4 * MIN, term: T + 20 * HOUR, spent: 4_120_000, rest: { until: T + 56 * MIN, text: "держится ли правка" } },
  { name: "bench", title: "Убрать дубликаты в коде", state: "busy", doing: "Команда npx vitest run", last: T - MIN, term: T + 3 * DAY, spent: 11_800_000, now: { text: "круг 12: три правила срока сводит к одному", at: T - 9 * MIN } },
  { name: "crawl", title: "Каталог цен: полнота", state: "idle", last: T - 30 * MIN, term: T + 5 * HOUR, spent: 640_000 },
];
const nap = (id: string, term: string, why: string, at: number) => [reply([use(id, "mcp__fleet__session_rest", "other", { to: "shop-deploy@server", in: term, text: why })], at), got(id, JSON.stringify({ until: at + 15 * MIN }), at + 300)];
/** Разговор отдыхающей: два названных отдыха и один отказ — дольше предела. */
export const persistTalk = (T: number) => [
  say("Выложи новую версию магазина и доведи выкладку до рабочего состояния.", T - 45 * MIN),
  reply([text("Выложила: две машины из трёх. Посмотрю, когда встанут все.")], T - 40 * MIN), ...nap("rest1", "2m", "все три машины встали?", T - 40 * MIN),
  reply([text("**Через пять минут пошли ошибки: 38 в минуту.** Не хватает соединений с базой. Подняла предел до 30 и выложила снова.")], T - 30 * MIN),
  reply([use("rest2", "mcp__fleet__session_rest", "other", { to: "shop-deploy@server", in: "24h", text: "утром проверю" })], T - 29 * MIN), got("rest2", "bad_input: отдых не длиннее 12 часов", T - 29 * MIN, undefined, true),
  reply([text("Магазин работает: 20 минут без ошибок.")], T - 4 * MIN), ...nap("rest3", "1h", "держится ли правка", T - 4 * MIN),
];
const SHEET = "**Направление** · Удали все дубликаты из моего кода.\n\n**Мерка** · правил, решаемых в двух местах: 31 → 19 · тесты зелёные\n\n**Сейчас** · срок запроса: три копии → одна\n\n**Сделано**\n- 11 · разбор адреса: 2 → 1 · оставлено\n- 10 · слова отказов: 4 → 1 · оставлено\n- 9 · таймеры повтора · откачено, случаи разные\n\n**Приёмы**\n- работает: искать от понятия, 9 из 11\n- не работает: искать похожие строки, 1 из 8\n\n**Дальше** · почему копии появляются";
export const sheetOf = (callsign: string) => ({ text: callsign.startsWith("bench@") ? SHEET : "" });
/** Как Host: включённый режим ставит свободной сессии отдых на час и начинает счёт; снятый убирает и то и другое; прошедший час — отказ. */
export function persistPatch(s: SessionRow, persist: number | null | undefined, now: number): Partial<SessionRow> {
  if (persist === undefined) return {};
  if (persist === null) return { rest: undefined, spent: undefined };
  if (persist <= now) throw new Refusal("bad_spec", "persist: срок уже прошёл");
  return { spent: s.spent ?? 0, ...(s.state === "idle" ? { rest: s.rest ?? { until: Math.min(now + HOUR, persist), text: "отдых назван не был" } } : {}) };
}
