// Определение мастерской пятого проекта коробки — «мастерская»: одна роль и одна доска. Лежит в папке кусочка того же репозитория
// (shop/workshop.json); проект ведёт мастерская, а не фабрика. Применяет и гоняет живая проверка «мастерская: тикет на доске»
// (tools/fleet/live-workshop.mjs).

/** Проект, папка кусочка с его определением, роль и её доска. */
export const PROJECT = "shop", FOLDER = "shop", ROLE = "hand", BOARD = "problems";

/** Файл определения: сессий роль не открывает — тикеты берут пробные сессии проверки. */
export function definition({ model }) {
  return {
    project: PROJECT,
    roles: { [ROLE]: { title: "Работник", duties: "Берёт тикеты с доски проблем", boards: [BOARD], model } },
    boards: { [BOARD]: { title: "Проблемы", about: "Что болит: симптом, где, сколько раз", owner: ROLE } },
  };
}
