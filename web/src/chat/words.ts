// Слова ленты и панели таблицами: что сказала машина → что видит человек. Незнакомое значение показывается как есть.

/** Конец фоновой работы словами договора: слово и тон строки. Работа, итога которой харнес не назвал (gone), строки не даёт. */
export const TASK_END: Record<string, [string, "ok" | "bad" | "wait"]> = {
  done: ["Задача завершена", "ok"],
  failed: ["Задача упала", "bad"],
  stopped: ["Задача остановлена", "wait"],
};

/** Части контекста в панели своими подписями. */
export const CONTEXT_PARTS: Record<string, string> = {
  Messages: "Разговор",
  Skills: "Скилы",
  "Custom agents": "Свои агенты",
  "Autocompact buffer": "Запас на сжатие",
  "System prompt": "Системная подсказка",
  "System tools": "Инструменты",
  "MCP tools": "Инструменты MCP",
  "Memory files": "CLAUDE.md и память",
  "Free space": "Свободно",
};

export const STATUS_LABELS: Record<string, string> = {
  Version: "Версия",
  "Session name": "Имя",
  "Session ID": "Номер",
  "Session kind": "Вид",
  cwd: "Папка",
  "Login method": "Вход",
  Organization: "Организация",
  Email: "Почта",
  Model: "Модель",
  "MCP servers": "MCP",
  "Setting sources": "Настройки",
  Memory: "Память",
};
