// Проект на мастерской, который переезжает на Верфь, — общий вход тестов переезда: yard-move.test.ts и yard-move-midway.test.ts.
import { act, DEF } from "./coders.ts";
import { HOUR, MIN, number, session, site, type Site } from "./yard.ts";
import { event } from "../src/modules/work/contract.ts";

export const DEATHS = { title: "Смертей в час", goal: "≤ 7.7 в час", every: "1h", check: { at: "@laptop", run: "deaths", for: "30s" } };
export const SHOP = { ...DEF, events: "problems", numbers: { deaths: { ...DEATHS, owner: "coder", board: "problems" } } };
export const YARD = { places: [{ path: "system", title: "Бот" }], tags: [{ name: "fight", place: "system/fight", lead: {} }, { name: "problems", title: "Беды", place: "system/problems" }], numbers: { deaths: number({ ...DEATHS, tag: "fight" }) } };

/** Проект на мастерской: корневая сессия, кодер роли и ведущая боя; yard.json уже лежит. */
export async function shop(def: object = YARD): Promise<Site> {
  const x = await site(def, [session("coder@laptop", 2, { by: ".workshop" }), session("coder-2@laptop", 3, { by: ".workshop" }), session("fight@laptop", 4)]);
  x.repo.files["workshop.json"] = JSON.stringify(SHOP);
  x.need(await x.s.ask("workshop.apply", { project: "site" }));
  return x;
}
export const post = async (x: Site, by: string, fields: object) => x.need<{ id: string }>(await act(x.s, by, { do: "post", board: "problems", ...fields })).id;
export const said = (x: Site, key: string) => event(x.s.env, x.outside, x.s.fleet, { project: "site", key, text: "секрет db-key не подошёл\nстрока журнала", by: ".secrets", trace: "t1" });
/** Всё, что бывает открытым: свободный, взятый, поручение, вопрос, ожидание, тикет числа и событие службы — и один закрытый. */
export async function full(x: Site) {
  x.says.set("deaths", () => "9");
  const free = await post(x, "root@laptop", { title: "Герой стоит у двери", gist: "Бьёт воздух", ready: "дверь открыта", machine: "run 41" });
  const held = await post(x, "root@laptop", { title: "Обойти столб" });
  x.need(await act(x.s, "coder@laptop", { do: "take", ticket: held, links: ["team/site#7"] }));
  const errand = await post(x, "root@laptop", { board: undefined, to: "coder@laptop", title: "Посчитай прогоны", ready: "число" });
  const question = await post(x, "coder@laptop", { board: "human", title: "Покупать реликвии?", in: "1d", or: "не покупаю" });
  const wait = await post(x, "coder@laptop", { board: undefined, to: "coder@laptop", title: "жду CI", in: "3h", or: "проверю CI" });
  const news = (await said(x, "secret:db")).id;
  const closed = await post(x, "root@laptop", { title: "Старое дело" });
  x.need(await x.s.ask("board.do", { do: "close", ticket: closed, outcome: "dropped", line: "не нужно" }));
  await x.run(Date.now() + HOUR + MIN);
  const red = x.need<{ boards: { tickets: { id: string; title: string }[] }[] }>(await x.s.ask("board.get", { project: "site", board: "problems" })).boards[0]!.tickets.find((t) => t.title.startsWith("Смертей"))!.id;
  x.heard();
  return { free, held, errand, question, wait, news, red, closed };
}
/** Все дела Верфи, что стали из тикетов: прежний номер → номер дела, по одному. */
export const all = (x: Site) => x.db().all<{ was: string; n: number }>("SELECT was, n FROM cases WHERE was IS NOT NULL ORDER BY n");
