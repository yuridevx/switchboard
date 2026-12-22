// Адрес страницы — единственное место, где записано, что открыто: его несёт ссылка, и кнопка «Назад» возвращает прежнее.
import { useSyncExternalStore } from "react";

/** Что открыто: сегодня · табло проектов (телефон) · проект · сессия · тикет · роль мастерской · новая сессия · флот. in — проект, из чьего списка открыли; name — начало имени новой сессии. */
export type Route = { at: "today" | "rooms" | "room" | "session" | "ticket" | "role" | "new" | "fleet"; id: string; in?: string; name?: string };

const parse = (hash: string): Route => {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const [at = "", ...rest] = path.split("/");
  const from = new URLSearchParams(query), opt = (k: "in" | "name") => (from.has(k) ? { [k]: from.get(k)! } : {});
  const ats = ["rooms", "room", "session", "ticket", "role", "new", "fleet"] as const;
  return { at: ats.find((x) => x === at) ?? "today", id: decodeURIComponent(rest.join("/")), ...opt("in"), ...opt("name") };
};
let last = location.hash, route = parse(last);
const read = () => (location.hash === last ? route : ((last = location.hash), (route = parse(last))));
export const useRoute = (): Route => useSyncExternalStore((f) => (addEventListener("hashchange", f), () => removeEventListener("hashchange", f)), read);

export function href(r: Partial<Route>): string {
  const q = new URLSearchParams([["in", r.in], ["name", r.name]].filter((x): x is [string, string] => x[1] !== undefined));
  return `#/${r.at === "today" ? "" : (r.at ?? "")}${r.id ? "/" + encodeURIComponent(r.id) : ""}${q.size ? "?" + q : ""}`;
}
export const go = (r: Partial<Route>): void => void (location.hash = href(r));
