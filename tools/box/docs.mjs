// Определение фабрики третьего проекта коробки — «документы»: пост, которому идёт работа «свести к закреплённому», правило входа fixed,
// устав документов — виды (правила и скилы), место и словарь тегов. Лежит в папке кусочка того же репозитория (docs/factory.json);
// применяют и гоняют живые проверки «документы» (tools/fleet/live-docs.mjs) и «скилы документов» (tools/fleet/live-doc-skills.mjs).
import { say, tool, turn } from "../fleet/turn.mjs";

/** Проект, папка кусочка с его определением, пост правила fixed, вид документа, место, вид документов-скилов и тег проекта. */
export const PROJECT = "docs", FOLDER = "docs", KEEPER = "keeper", KIND = "rules", PLACE = "core", SKILL = "skills", TAG = "ядро";
/** Заметка, которой пост сдаёт тикет правила fixed. */
export const FIXED_NOTE = "сведено";

/** Файл определения: папка сессии поста — в папке коробки. */
export function definition({ state, key, model, machines }) {
  const dir = state.replaceAll("\\", "/");
  return {
    project: PROJECT,
    posts: { [KEEPER]: { title: "Хранитель", at: "@" + machines[0], cwd: dir + "/keeper", key, model, for: "5m" } },
    on: [{ name: "fixed", to: KEEPER, title: "Свести к закреплённому", text: turn(tool("mcp__fleet__ticket_set", { ticket: "{id}", verdict: "done", note: FIXED_NOTE }), say("сведено")) }],
    kinds: [{ name: KIND, title: "Правила", one: "правила", about: "Закреплённое о месте проекта" }, { name: SKILL, title: "Скилы", one: "скил", about: "Как здесь делают работу", skill: true }],
    places: [{ path: PLACE, title: "Ядро", about: "То, на чём стоит остальное" }],
    tags: [{ name: TAG, title: "Ядро", about: "То, на чём стоит остальное" }],
  };
}
