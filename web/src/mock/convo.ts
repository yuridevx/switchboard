// Разговоры мока — записями разговора и живыми кусками договора: входящее, ответ модели с вызовами инструментов, субагент, список дел, конец хода.
// Запись здесь — без разговора, места и позывного: их ставит мок флота, как ядро Host.
import type { Action, FeedEvent, Kind, Live, OutPart, Tag, TalkRecord } from "@sb/protocol";

let n = 0;
export const uid = (p = "u") => `${p}${(++n).toString(36)}`;
const MODEL = "claude-fable-5-2";
/** Человек у страницы мока. */
export const ME = "~yuri@example.com", MY_ADDR = "pult" + ME;

type Placeless<T> = T extends unknown ? Omit<T, "talk" | "seq" | "session"> : never;
/** Запись без места. */
export type Rec = Placeless<TalkRecord>;
type Bare<K extends Rec["kind"]> = Extract<Rec, { kind: K }>;
/** То, что мок кладёт в ленту: запись или живой кусок. */
export type Ev = Rec | Live;
export const isRec = (e: Ev): e is Rec => "kind" in e;

/** Сообщение человека. */
export const say = (text: string, at: number, extra: Partial<Bare<"in">> = {}): Bare<"in"> => ({ kind: "in", id: uid(), from: MY_ADDR, text, at, ...extra });
/** Ответ модели — один её вызов: части по порядку; under — номер вызова субагента. */
export const reply = (parts: OutPart[], at: number, under?: string, model = MODEL): Bare<"out"> => ({
  kind: "out", harness: "claude", model, parts, at, usage: { in: 1200, out: 420, cached: 36_000, written: 2800 }, ...(under ? { under } : {}),
});
export const text = (t: string): OutPart => ({ t: "text", text: t });
/** Вызов инструмента: имя у харнеса, род действия и вход в общих полях рода. */
export const use = (id: string, tool: string, kind: Action, input: Record<string, unknown>): OutPart => ({ t: "call", id, tool, kind, input });
export const got = (id: string, said: string, at: number, under?: string, error = false): Bare<"tool"> => ({ kind: "tool", id, text: said, at, ...(under ? { under } : {}), ...(error ? { error } : {}) });
/** Конец хода: ответил. */
export const done = (at: number, ms: number): Bare<"end"> => ({ kind: "end", stop: "done", ms, at });
/** Беда сессии — строка журнала машины. */
export const trouble = (level: "warn" | "error", msg: string, why: string, at: number): Live => ({ t: "trouble", level, msg, why, at });

/** Ход «правка сайта»: чтение, список дел, правка, тесты, итог с таблицей. */
export function siteTurn(t: number, ask: string): Rec[] {
  const a = uid("t"), b = uid("t"), c = uid("t"), d = uid("t"), e = uid("t");
  return [
    say(ask, t),
    reply([text("Посмотрю, как сейчас собрана шапка, и где она ломается на узких экранах."), use(a, "Read", "read", { path: "src/components/Header.tsx" })], t + 4_000),
    got(a, "export function Header() {\n  return (\n    <header className=\"header\">\n      <Logo />\n      <Nav items={items} />\n      <UserMenu />\n    </header>\n  );\n}", t + 5_000),
    reply([use(b, "TodoWrite", "todos", { todos: [
      { content: "Перевести шапку на сетку", status: "completed", activeForm: "Перевожу шапку на сетку" },
      { content: "Свернуть меню в кнопку на узком экране", status: "in_progress", activeForm: "Сворачиваю меню" },
      { content: "Прогнать тесты и снимки", status: "pending", activeForm: "Гоняю тесты" },
    ] })], t + 9_000),
    got(b, "Todos have been modified successfully", t + 9_500),
    reply([use(c, "Edit", "edit", { path: "src/components/Header.tsx", old: "<Nav items={items} />", new: "{narrow ? <MenuButton items={items} /> : <Nav items={items} />}" })], t + 21_000),
    got(c, "The file src/components/Header.tsx has been updated.", t + 21_600),
    reply([use(d, "Bash", "command", { command: "npm test -- header", description: "Тесты шапки" })], t + 30_000),
    got(d, " ✓ src/components/Header.test.tsx (6 tests) 412ms\n\n Test Files  1 passed (1)\n      Tests  6 passed (6)", t + 41_000),
    reply([use(e, "TodoWrite", "todos", { todos: [
      { content: "Перевести шапку на сетку", status: "completed" },
      { content: "Свернуть меню в кнопку на узком экране", status: "completed" },
      { content: "Прогнать тесты и снимки", status: "completed" },
    ] })], t + 43_000),
    got(e, "Todos have been modified successfully", t + 43_400),
    reply([text("Шапка больше не ломается на узких экранах: меню сворачивается в кнопку ниже 720 px.\n\n| Проверка | До | После |\n|---|---|---|\n| Тесты шапки | 5 из 6 | 6 из 6 |\n| Ширина без прокрутки | от 860 px | от 320 px |\n\nИзменён один файл:\n\n```tsx\n{narrow ? <MenuButton items={items} /> : <Nav items={items} />}\n```\n\nСнимки на 390 и 1440 лежат в `shots/header/`.")], t + 52_000),
    done(t + 53_000, 53_000),
  ];
}

/** Ход с субагентом: исследование перед правкой. */
export function researchTurn(t: number, ask: string): Rec[] {
  const task = uid("t"), g = uid("t"), r = uid("t"), w = uid("t");
  return [
    say(ask, t),
    reply([text("Сначала выясню, где ещё используется старый клиент оплаты."), use(task, "Task", "agent", { description: "Найти все вызовы старого клиента оплаты", subagent_type: "Explore", prompt: "Найди все импорты payments/legacy и места вызова charge()" })], t + 3_000),
    reply([use(g, "Grep", "search", { query: "payments/legacy", glob: "**/*.ts" })], t + 6_000, task, "claude-opus-5-5"),
    got(g, "src/checkout/pay.ts:3\nsrc/admin/refund.ts:8\nsrc/jobs/renew.ts:2", t + 7_000, task),
    reply([use(r, "Read", "read", { path: "src/jobs/renew.ts" })], t + 9_000, task),
    got(r, "import { charge } from \"../payments/legacy\";\n\nexport async function renew(sub: Subscription) {\n  return charge(sub.customer, sub.price);\n}", t + 10_000, task),
    got(task, "Старый клиент зовут три файла: checkout/pay.ts, admin/refund.ts, jobs/renew.ts. Во всех — только charge().", t + 14_000),
    reply([use(w, "Bash", "command", { command: "git grep -n \"charge(\" -- src | wc -l" })], t + 17_000),
    got(w, "3", t + 18_000),
    reply([text("Старый клиент оплаты зовут три файла, все через `charge()`. Заменить можно одной обёрткой без правки вызовов:\n\n1. `checkout/pay.ts` — оплата заказа\n2. `admin/refund.ts` — возврат\n3. `jobs/renew.ts` — продление подписки\n\nДелаю обёртку?")], t + 24_000),
    done(t + 25_000, 25_000),
  ];
}

/** Короткий ход: вопрос и ответ. */
export function shortTurn(t: number, ask: string, answer: string): Rec[] {
  return [say(ask, t), reply([text(answer)], t + 6_000), done(t + 7_000, 7_000)];
}

/** Ход, который идёт сейчас: шаги выдаются по одному таймером мока. */
export function liveSteps(now: () => number, about: string): Array<() => Ev[]> {
  const a = uid("t"), b = uid("t"), c = uid("t");
  return [
    () => [reply([text(`Берусь: ${about}. Сначала посмотрю, что уже есть.`), use(a, "Glob", "search", { query: "src/**/*.ts" })], now())],
    () => [got(a, "src/index.ts\nsrc/routes.ts\nsrc/lib/http.ts\nsrc/lib/retry.ts", now())],
    () => [reply([use(b, "Read", "read", { path: "src/lib/http.ts" })], now())],
    () => [got(b, "export async function http(url: string, init?: RequestInit) {\n  const res = await fetch(url, init);\n  if (!res.ok) throw new Error(`HTTP ${res.status}`);\n  return res.json();\n}", now())],
    () => [reply([text("Нашёл место. Добавляю предел ожидания и слово отказа вместо голого исключения."), use(c, "Edit", "edit", { path: "src/lib/http.ts", old: "const res = await fetch(url, init);", new: "const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });" })], now())],
    () => [got(c, "The file src/lib/http.ts has been updated.", now())],
    () => [reply([text("Готово: у запроса теперь предел 10 секунд, отказ приходит словом `timeout`. Тесты `http` — 9 из 9.")], now()), done(now(), 48_000)],
  ];
}

/** Входящее от флота, как его записывает машина: отправитель и тег с видом — что это и чем вызвано. */
export const peer = (from: string, body: string, at: number, kind: Kind = "message", attrs: Omit<Tag, "kind"> = {}): Bare<"in"> => ({ kind: "in", id: uid(), from, text: body, at, tag: { kind, ...attrs } });

/** Записи на своих местах по порядку — как их ставит ядро Host: after — место последней записи разговора; talk — разговор флота, который сессия ведёт. */
export function seated(items: readonly Ev[], session: string, after = 0, talk = `talk-${session}`): FeedEvent[] {
  let seq = after;
  return items.map((e) => (isRec(e) ? ({ ...e, talk, session, seq: ++seq } as TalkRecord) : e));
}
