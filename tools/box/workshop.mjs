// Определение мастерской пятого проекта коробки — «мастерская»: одна роль и одна доска. Лежит в папке кусочка того же репозитория
// (shop/workshop.json); проект ведёт мастерская, а не фабрика. Применяет и гоняет живая проверка «мастерская: тикет на доске»
// (tools/fleet/live-workshop.mjs).

/** Проект, папка кусочка с его определением, роль, её доска и вид документа, запись которого будит роль. */
export const PROJECT = "shop", FOLDER = "shop", ROLE = "hand", BOARD = "problems", KIND = "note";

/** Файл определения: работник роли — одна сессия на первой машине, её открывает применение определения; папка — в папке коробки.
 *  Тикеты берут пробные сессии проверки, работника будят её пинок и запись документа проекта. */
export function definition({ state, key, model, machines }) {
  return {
    project: PROJECT,
    roles: { [ROLE]: { title: "Работник", duties: "Берёт тикеты с доски проблем", boards: [BOARD], at: "@" + machines[0], cwd: state.replaceAll("\\", "/") + "/hand", key, model, wake: { work: [{ when: "doc", kinds: [KIND] }] } } },
    kinds: [{ name: KIND, title: "Заметки", one: "заметка" }],
    boards: { [BOARD]: { title: "Проблемы", about: "Что болит: симптом, где, сколько раз", owner: ROLE } },
  };
}
