// Карта проекта: его области, что в каждой есть, куда она идёт и какой тикет о чём. В прототипе — из файла рядом; в коде — реестр памяти, учёт пользования и доски.
import { useEffect, useState } from "react";
import { count } from "../../lib/time.ts";
import type { Item, Shop } from "./model.ts";

export type Use = { people: Array<{ who: string; n: number; days: number; phone: number }>; stuck: number; refused: number; slow: number; again: number; left: number; sign: string };
export type Feat = { id: string; place: string; title: string; about: string; drawn: boolean; news?: string; use?: Use; designs: Array<{ id: string; title: string }> };
export type Place = { path: string; title: string; about: string; to?: string };
export type Whole = { root: string; unit: [string, string, string]; vision: string; lines: Array<{ b: string; t: string }>; places: Place[]; feats: Feat[]; at: Record<string, { p: string; f: string[] }> };

let file: Promise<Record<string, Whole>> | undefined;
export function useWhole(project: string): Whole | undefined {
  const [all, setAll] = useState<Record<string, Whole>>();
  useEffect(() => { void (file ??= fetch("/whole.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}))).then(setAll); }, []);
  return all?.[project];
}

/** Тикеты области: что о ней сделано и что открыто. */
export const inPlace = (s: Shop, w: Whole, path?: string): { done: Item[]; open: Item[] } => {
  const l = [...s.items.values()].filter((x) => (path === undefined ? !w.at[x.t.id] : w.at[x.t.id]?.p === path) && x.fate !== "you");
  return { done: l.filter((x) => x.fate === "done"), open: l.filter((x) => x.t.state !== "closed") };
};
export const onFeat = (s: Shop, w: Whole, id: string): Item[] => [...s.items.values()].filter((x) => w.at[x.t.id]?.f.includes(id));
/** Сколько раз фичей пользовались — ступенью: никто, редко, часто, каждый день. */
export const uses = (f: Feat) => f.use?.people.reduce((n, p) => n + p.n, 0) ?? 0;
/** Чем пользуются — одной фразой: кто и как часто, где споткнулись. */
export function usedWord(f: Feat): string {
  const p = f.use?.people.filter((x) => x.n) ?? [], days = Math.max(0, ...p.map((x) => x.days)), u = f.use;
  if (!u) return "сколько ею пользуются, не считаем";
  if (!p.length) return "за 30 дней никто не пользовался";
  const often = days > 24 ? "каждый день" : `${count(days, "день", "дня", "дней")} из 30`, trip = [u.refused && count(u.refused, "отказ", "отказа", "отказов"), u.again && `${count(u.again, "раз", "раза", "раз")} нажали снова`, u.slow && `${count(u.slow, "долгое ожидание", "долгих ожидания", "долгих ожиданий")}`].filter(Boolean).join(", ");
  return `${often}${p.length > 1 ? `, ${count(p.length, "человек", "человека", "человек")}` : ""}${trip ? ` · ${trip}` : ""}`;
}
/** Спотыкаются: с запинкой каждый пятый раз или чаще, и таких раз хотя бы два. */
export const trips = (f: Feat) => !!f.use && f.use.stuck > 1 && f.use.stuck * 5 >= uses(f);
export const levelOf = (f: Feat) => { const n = uses(f); return n === 0 ? 0 : n < 10 ? 1 : n < 60 ? 2 : n < 400 ? 3 : 4; };
