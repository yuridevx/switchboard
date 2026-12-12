// Определение шестого проекта коробки — «книга»: мастерская с числами книги метрик. Число «строк» меряет команда на первой машине;
// когда коробке дан ClickHouse, к нему ведёт подключение и ещё два числа меряют запросы: «ответ» читает, «запись» пробует завести
// таблицу — тем же подключением, и получает отказ базы. Пароль подключения — ключ флота вида clickhouse. Четвёртое число — готовая мера
// мастерской «срочные без хозяина» по событиям тикетов в истории флота (тот же ClickHouse): роль называет его условием побудки.
// Лежит в папке кусочка того же репозитория (book/workshop.json, запросы — book/numbers/); рядом — определение без чисел
// (book-off/workshop.json): им проверка «книга: мера числа» (tools/fleet/live-book.mjs) снимает сроки чисел, когда кончила.

/** Проект, папки определений (с числами и без), доска, ключ с паролем базы и числа. */
export const PROJECT = "book", FOLDER = "book", FOLDER_OFF = "book-off", ROLE = "counter", BOARD = "perf", KEY = "box-db";
export const BY_COMMAND = "lines", BY_QUERY = "answer", BY_WRITE = "write", BY_URGENT = "urgent-free";
/** Готовые меры мастерской о ней самой: числа названы именем меры; цель «≥ 0» — только показ, тикета о них нет. */
export const OWN = { "idle-sessions": { hours: "24", human: "no" }, "fact-done": { hours: "24" }, "dup-caught": { hours: "24" }, "empty-wakes": { hours: "24" }, "free-age": { board: BOARD }, "stale-taken": { board: BOARD, minutes: "60" }, "fix-held": { hours: "24" }, "fix-kept": { hours: "24" }, "fix-failed": { hours: "24" }, "self-closed": { hours: "24" }, given: { hours: "24" } };
/** Название числа-условия: им оно названо в сводке побудки. */
export const URGENT_TITLE = "Срочные без хозяина";
/** Что отдают меры: команда — 7, запрос — 42. */
export const LINES = 7, ANSWER = 42;

/** Работник роли — одна сессия на первой машине: её открывает применение определения; папка — в папке коробки. */
const base = ({ state, key, model, machines }) => ({
  project: PROJECT,
  roles: { [ROLE]: { title: "Хозяин чисел", duties: "Держит числа книги в цели", boards: [BOARD], at: "@" + machines[0], cwd: state.replaceAll("\\", "/") + "/counter", key, model } },
  boards: { [BOARD]: { title: "Перформанс", about: "Числа, ушедшие от цели", owner: ROLE } },
});

/** Файлы репозитория: определение с числами, тексты запросов и определение без чисел. history — адрес ClickHouse коробки или null. */
export function files({ history, ...defs }) {
  const { machines } = defs;
  const number = (title, measure) => ({ title, owner: ROLE, goal: "≥ 1", every: "2s", ...measure });
  const plain = base(defs);
  const def = {
    ...plain,
    ...(history ? { roles: { [ROLE]: { ...plain.roles[ROLE], wake: { numbers: [BY_URGENT] } } } } : {}),
    numbers: {
      [BY_COMMAND]: number("Строк в выводе", { check: { at: "@" + machines[0], run: `echo "${LINES} lines"`, for: "30s" } }),
      ...(history ? { [BY_QUERY]: number("Ответ базы", { from: "box", query: "numbers/answer.sql" }), [BY_WRITE]: number("Запись в базу", { from: "box", query: "numbers/write.sql" }),
        [BY_URGENT]: { ...number(URGENT_TITLE, { from: "box", measure: BY_URGENT, params: { board: BOARD } }), goal: "= 0" },
        ...Object.fromEntries(Object.entries(OWN).map(([name, params]) => [name, { ...number(`Мера мастерской ${name}`, { measure: name, params }), goal: "≥ 0" }])) } : {}),
    },
    connections: history ? { box: { kind: "clickhouse", url: history.origin, user: decodeURIComponent(history.username) || "default", key: KEY } } : {},
  };
  return {
    [`${FOLDER}/workshop.json`]: JSON.stringify(def, null, 2),
    [`${FOLDER}/numbers/answer.sql`]: `SELECT ${ANSWER} AS value, 'коробка' AS source\n`,
    [`${FOLDER}/numbers/write.sql`]: "CREATE TABLE box_book_write (a Int8) ENGINE = Memory\n",
    [`${FOLDER_OFF}/workshop.json`]: JSON.stringify(base(defs), null, 2),
  };
}
