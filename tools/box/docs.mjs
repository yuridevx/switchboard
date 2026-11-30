// Определение фабрики третьего проекта коробки — «документы»: пост, которому идёт работа «свести к закреплённому», правило входа fixed,
// сайт фабрики и устав документов — вид и место. Лежит в папке кусочка того же репозитория (docs/factory.json); применяет и гоняет
// живая проверка «документы» (tools/fleet/live-docs.mjs).
import { say, tool, turn } from "../fleet/turn.mjs";

/** Проект, папка кусочка с его определением, пост правила fixed, сайт фабрики, вид документа и место. */
export const PROJECT = "docs", FOLDER = "docs", KEEPER = "keeper", SITE = "box-docs", KIND = "rules", PLACE = "core";
/** Заметка, которой пост сдаёт тикет правила fixed. */
export const FIXED_NOTE = "сведено";

/** Файл определения: папка сессии поста — в папке коробки. */
export function definition({ state, key, model, machines }) {
  const dir = state.replaceAll("\\", "/");
  return {
    project: PROJECT,
    site: SITE,
    posts: { [KEEPER]: { title: "Хранитель", at: "@" + machines[0], cwd: dir + "/keeper", key, model, for: "5m" } },
    on: [{ name: "fixed", to: KEEPER, title: "Свести к закреплённому", text: turn(tool("mcp__fleet__ticket_set", { ticket: "{id}", verdict: "done", note: FIXED_NOTE }), say("сведено")) }],
    kinds: [{ name: KIND, title: "Правила", one: "правила", about: "Закреплённое о месте проекта" }],
    places: [{ path: PLACE, title: "Ядро", about: "То, на чём стоит остальное" }],
  };
}
