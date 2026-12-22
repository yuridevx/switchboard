// Стенд «Фабрики»: флот стенда «Мастерской», проект «site» которого ведёт фабрика, — для её собственных тестов. Уйдёт вместе с ней.
import { expect } from "vitest";
import type { Env } from "../src/env.ts";
import type { Stand } from "./stand.ts";
import { REPO, repoFleet } from "./workshop.ts";

/** Что сейчас лежит в factory.json репозитория ролей и на каком коммите: тест меняет поля — следующее применение читает новое.
 *  dir — папка кусочка, в которой лежит файл; нет — он в корне. */
export type DefFile = { text: string; sha: string; dir?: string };

/** Флот с проектом «site» на фабрике и её определением file в репозитории ролей. */
export const factoryFleet = (file: DefFile, env?: Partial<Env>): Promise<Stand> =>
  repoFleet({ get files(): Record<string, string> { return file.text ? { [`${file.dir ? file.dir + "/" : ""}factory.json`]: file.text } : {}; }, get sha() { return file.sha; } }, env, "factory");

/** Флот, у проекта «site» которого применено определение def. */
export async function appliedFleet(def: unknown, env?: Partial<Env>) {
  const file: DefFile = { text: JSON.stringify(def), sha: "c1" };
  const s = await factoryFleet(file, env);
  const r = await s.ask("factory.apply", { project: "site", repo: REPO });
  expect(r).toMatchObject({ ok: true });
  return { s, file, result: r.result as { commit: string; posts: number; rules: number; opened: string[]; closed: string[]; failed: unknown[] } };
}
