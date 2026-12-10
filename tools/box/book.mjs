// Определение шестого проекта коробки — «книга»: мастерская с числами книги метрик. Число «строк» меряет команда на первой машине;
// когда коробке дан ClickHouse, к нему ведёт подключение и ещё два числа меряют запросы: «ответ» читает, «запись» пробует завести
// таблицу — тем же подключением, и получает отказ базы. Пароль подключения — ключ флота вида clickhouse.
// Лежит в папке кусочка того же репозитория (book/workshop.json, запросы — book/numbers/); рядом — определение без чисел
// (book-off/workshop.json): им проверка «книга: мера числа» (tools/fleet/live-book.mjs) снимает сроки чисел, когда кончила.

/** Проект, папки определений (с числами и без), доска, ключ с паролем базы и числа. */
export const PROJECT = "book", FOLDER = "book", FOLDER_OFF = "book-off", BOARD = "perf", KEY = "box-db";
export const BY_COMMAND = "lines", BY_QUERY = "answer", BY_WRITE = "write";
/** Что отдают меры: команда — 7, запрос — 42. */
export const LINES = 7, ANSWER = 42;

const base = ({ model }) => ({
  project: PROJECT,
  roles: { keeper: { title: "Хозяин чисел", duties: "Держит числа книги в цели", boards: [BOARD], model } },
  boards: { [BOARD]: { title: "Перформанс", about: "Числа, ушедшие от цели", owner: "keeper" } },
});

/** Файлы репозитория: определение с числами, тексты запросов и определение без чисел. history — адрес ClickHouse коробки или null. */
export function files({ model, machines, history }) {
  const number = (title, measure) => ({ title, owner: "keeper", goal: "≥ 1", every: "2s", ...measure });
  const def = {
    ...base({ model }),
    numbers: {
      [BY_COMMAND]: number("Строк в выводе", { check: { at: "@" + machines[0], run: `echo "${LINES} lines"`, for: "30s" } }),
      ...(history ? { [BY_QUERY]: number("Ответ базы", { from: "box", query: "numbers/answer.sql" }), [BY_WRITE]: number("Запись в базу", { from: "box", query: "numbers/write.sql" }) } : {}),
    },
    connections: history ? { box: { kind: "clickhouse", url: history.origin, user: decodeURIComponent(history.username) || "default", key: KEY } } : {},
  };
  return {
    [`${FOLDER}/workshop.json`]: JSON.stringify(def, null, 2),
    [`${FOLDER}/numbers/answer.sql`]: `SELECT ${ANSWER} AS value, 'коробка' AS source\n`,
    [`${FOLDER}/numbers/write.sql`]: "CREATE TABLE box_book_write (a Int8) ENGINE = Memory\n",
    [`${FOLDER_OFF}/workshop.json`]: JSON.stringify(base({ model }), null, 2),
  };
}
